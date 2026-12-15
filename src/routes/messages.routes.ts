import { type FastifyPluginAsync, type RouteShorthandOptions } from "fastify";
import type { MessageDTO } from "../../shared/contracts.js";
import { messageService } from "../services/message.service.js";
import { requireUserAuth } from "../hooks/auth.hooks.js";

const replyToSchema = {
    anyOf: [
        {
            type: "object",
            properties: {
                id: { type: "integer" },
                senderId: { type: "string", format: "uuid" },
                content: { type: "string" },
                isDeleted: { type: "boolean" },
            },
            required: ["id", "senderId", "content", "isDeleted"],
        },
        { type: "null" },
    ],
};

const messageSchema = {
    type: "object",
    properties: {
        id: { type: "integer" },
        topicId: { type: "integer" },
        senderId: { type: "string", format: "uuid" },
        content: { type: "string" },
        isDeleted: { type: "boolean" },
        createdAt: { type: "string" },
        replyTo: replyToSchema,
    },
};

export const messageRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.addHook("preHandler", requireUserAuth);

    const getMessagesOptions: RouteShorthandOptions = {
        schema: {
            description: "Retourne l'historique paginé des messages d'un salon",
            tags: ["Messages"],
            security: [{ bearerAuth: [] }],
            params: {
                type: "object",
                required: ["topicId"],
                properties: {
                    topicId: { type: "integer", minimum: 1 },
                },
            },
            querystring: {
                type: "object",
                properties: {
                    limit: { type: "integer", default: 50, minimum: 1, maximum: 100 },
                    beforeId: { type: "integer", minimum: 1 },
                },
            },
            response: {
                200: {
                    type: "array",
                    items: messageSchema,
                },
            },
        },
    };

    fastify.get<{
        Params: { topicId: string };
        Querystring: { limit?: number; beforeId?: number };
        Reply: MessageDTO[] | { error: string };
    }>("/topics/:topicId/messages", getMessagesOptions, async (req, res) => {
        const topicId = Number(req.params.topicId);
        const userId = req.userId!;
        const tenantId = req.authUser?.tenantId;
        const displayName = req.authUser?.displayName
        const { limit = 50, beforeId } = req.query;

        try {
            const messages = await messageService.getTopicMessages(topicId, userId, limit, beforeId, tenantId, displayName);
            return res.code(200).send(messages);
        } catch (err: unknown) {
            fastify.log.error(err, "Error getting messages");
            const errorMsg = err instanceof Error ? err.message : "INTERNAL_ERROR";
            const status = errorMsg === "TOPIC_NOT_FOUND"
                ? 404
                : errorMsg === "FORBIDDEN_NOT_PARTICIPANT" ? 403 : 400;
            return res.code(status).send({ error: errorMsg });
        }
    });

    const deleteMessageOptions: RouteShorthandOptions = {
        schema: {
            description: "Applique un effacement logique après vérification de l'auteur",
            security: [{ bearerAuth: [] }],
            tags: ["Messages"],
            params: {
                type: "object",
                required: ["messageId"],
                properties: {
                    messageId: { type: "integer", minimum: 1 },
                },
            },
            response: {
                200: messageSchema,
            },
        },
    };

    fastify.delete<{
        Params: { messageId: string };
        Reply: MessageDTO | { error: string };
    }>("/messages/:messageId", deleteMessageOptions, async (req, res) => {
        const messageId = Number(req.params.messageId);
        const userId = req.userId!;
        const tenantId = req.authUser?.tenantId;

        try {
            const deletedDto = await messageService.deleteMessage(messageId, userId, tenantId);
            return res.code(200).send(deletedDto);
        } catch (err: unknown) {
            fastify.log.error(err, "Error deleting messages");
            const errorMsg = err instanceof Error ? err.message : "INTERNAL_ERROR";
            const status = errorMsg === "MESSAGE_NOT_FOUND"
                ? 404
                : errorMsg === "FORBIDDEN_NOT_AUTHOR" ? 403 : 400;
            return res.code(status).send({ error: errorMsg });
        }
    });
};
