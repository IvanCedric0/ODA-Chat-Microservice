import type { Server as HttpServer } from "node:http";
import { Server, type DefaultEventsMap } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "../../shared/contracts.js";
import { verifyJwtToken } from "../services/auth.service.js";
import { MessageService, messageService } from "../services/message.service.js";

interface SocketData {
    userId: string;
    tenantId: string;
    displayName: string;
}

type ChatSocketServer = Server<
    ClientToServerEvents,
    ServerToClientEvents,
    DefaultEventsMap,
    SocketData
>;

type SocketMessageService = Pick<
    MessageService,
    "verifyUserTopicParticipation" | "getTopicMessages" | "postMessage" | "deleteMessage"
>;

const errorMessages: Record<string, string> = {
    EMPTY_MESSAGE: "Le message ne peut pas être vide.",
    FORBIDDEN_NOT_AUTHOR: "Vous ne pouvez supprimer que vos propres messages.",
    FORBIDDEN_NOT_PARTICIPANT: "Vous ne participez pas à ce salon.",
    INVALID_PAYLOAD: "Données de message invalides.",
    MESSAGE_NOT_FOUND: "Message introuvable.",
    TOPIC_NOT_FOUND: "Salon introuvable.",
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isPositiveInteger(value: unknown): value is number {
    return Number.isInteger(value) && Number(value) > 0;
}

function getErrorDetails(error: unknown): { code: string; message: string } {
    if (error instanceof Error && error.message in errorMessages) {
        return {
            code: error.message,
            message: errorMessages[error.message]!,
        };
    }

    return {
        code: "INTERNAL_ERROR",
        message: "Une erreur inattendue est survenue. Réessayez.",
    };
}

export function attachChatSocketServer(
    httpServer: HttpServer,
    logError: (error: unknown) => void,
    messages: SocketMessageService = messageService,
): ChatSocketServer {
    const io = new Server<
        ClientToServerEvents,
        ServerToClientEvents,
        DefaultEventsMap,
        SocketData
    >(httpServer);

    io.use(async (socket, next) => {
        const token: unknown = socket.handshake.auth?.token;
        if (typeof token !== "string" || !token) {
            next(new Error("UNAUTHORIZED"));
            return;
        }

        try {
            const user = await verifyJwtToken(token);
            if (!user) {
                next(new Error("UNAUTHORIZED"));
                return;
            }

            socket.data.userId = user.userId;
            socket.data.tenantId = user.tenantId;
            next();
        } catch {
            next(new Error("UNAUTHORIZED"));
        }
    });

    io.on("connection", (socket) => {
        const sendError = (error: unknown) => {
            const details = getErrorDetails(error);
            if (details.code === "INTERNAL_ERROR") {
                logError(error);
            }
            socket.emit("error_event", details);
        };

        socket.on("join_topic", async (payload) => {
            if (!isRecord(payload) || !isPositiveInteger(payload.topicId)) {
                sendError(new Error("INVALID_PAYLOAD"));
                return;
            }

            const { topicId } = payload;
            const room = `topic_${topicId}`;

            try {
                await messages.verifyUserTopicParticipation(socket.data.userId, topicId, socket.data.tenantId);
                await socket.join(room);
                const history = await messages.getTopicMessages(
                    topicId,
                    socket.data.userId,
                    50,
                    undefined,
                    socket.data.tenantId,
                );
                socket.emit("room_joined", { topicId, history });
            } catch (error) {
                await socket.leave(room);
                sendError(error);
            }
        });

        socket.on("send_message", async (payload) => {
            if (
                !isRecord(payload)
                || !isPositiveInteger(payload.topicId)
                || typeof payload.content !== "string"
            ) {
                sendError(new Error("INVALID_PAYLOAD"));
                return;
            }

            const replyToMessageId = payload.replyToMessageId;
            if (replyToMessageId !== undefined && !isPositiveInteger(replyToMessageId)) {
                sendError(new Error("INVALID_PAYLOAD"));
                return;
            }

            try {
                const message = await messages.postMessage(
                    payload.topicId,
                    socket.data.userId,
                    payload.content,
                    socket.data.tenantId,
                    socket.data.displayName,
                    replyToMessageId,
                );
                io.to(`topic_${payload.topicId}`).emit("new_message", message);
            } catch (error) {
                sendError(error);
            }
        });

        socket.on("delete_message", async (payload) => {
            if (
                !isRecord(payload)
                || !isPositiveInteger(payload.topicId)
                || !isPositiveInteger(payload.messageId)
            ) {
                sendError(new Error("INVALID_PAYLOAD"));
                return;
            }

            try {
                await messages.deleteMessage(
                    payload.messageId,
                    socket.data.userId,
                    socket.data.tenantId,
                );
                io.to(`topic_${payload.topicId}`).emit("message_deleted", {
                    topicId: payload.topicId,
                    messageId: payload.messageId,
                });
            } catch (error) {
                sendError(error);
            }
        });
    });

    return io;
}
