import assert from "node:assert/strict";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";
import { io as createSocketClient, type Socket } from "socket.io-client";
import { test } from "node:test";
import type { MessageDTO, ClientToServerEvents, ServerToClientEvents } from "../../shared/contracts.js";
import { env } from "../config/env.js";
import type { MessageService } from "../services/message.service.js";
import { attachChatSocketServer } from "../socket/chat.socket.js";

type ChatSocketClient = Socket<ServerToClientEvents, ClientToServerEvents>;

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const USER_10 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_20 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_99 = "99999999-9999-4999-8999-999999999999";

function createToken(userId: string): string {
    return jwt.sign(
        { sub: userId, tid: TENANT_ID, membership: "ACADEMICIAN", token_use: "access", client_id: "socket-test" },
        env.jwtSecret!,
        { expiresIn: "1h" },
    );
}

function createClient(url: string, userId: string): ChatSocketClient {
    return createSocketClient(url, {
        auth: { token: createToken(userId) },
        autoConnect: false,
        reconnection: false,
    }) as ChatSocketClient;
}

function connect(client: ChatSocketClient): Promise<void> {
    return new Promise((resolve, reject) => {
        client.once("connect", resolve);
        client.once("connect_error", reject);
        client.connect();
    });
}

function waitForRoomJoined(client: ChatSocketClient): Promise<{ topicId: number; history: MessageDTO[] }> {
    return new Promise((resolve) => client.once("room_joined", resolve));
}

function waitForMessage(client: ChatSocketClient): Promise<MessageDTO> {
    return new Promise((resolve) => client.once("new_message", resolve));
}

function expectNoMessage(client: ChatSocketClient, timeoutMs = 50): Promise<void> {
    return new Promise((resolve, reject) => {
        const onMessage = () => {
            clearTimeout(timeout);
            reject(new Error("Unexpected new_message event"));
        };
        const timeout = setTimeout(() => {
            client.off("new_message", onMessage);
            resolve();
        }, timeoutMs);
        client.once("new_message", onMessage);
    });
}

function waitForDeletion(client: ChatSocketClient): Promise<{ topicId: number; messageId: number }> {
    return new Promise((resolve) => client.once("message_deleted", resolve));
}

function waitForError(client: ChatSocketClient): Promise<{ code: string; message: string }> {
    return new Promise((resolve) => client.once("error_event", resolve));
}

test("Socket.IO authenticates users, joins authorized topics, and relays message events", async (t) => {
    const server = createServer();
    const storedMessages = new Map<number, MessageDTO>();
    let deleteCall: { messageId: number; userId: string; tenantId: string | undefined } | undefined;
    let markNonParticipantCheckStarted = () => {};
    const nonParticipantCheckStarted = new Promise<void>((resolve) => {
        markNonParticipantCheckStarted = resolve;
    });
    let rejectNonParticipantCheck: (error: Error) => void = () => {};
    const nonParticipantCheck = new Promise<never>((_resolve, reject) => {
        rejectNonParticipantCheck = reject;
    });

    const messages: Pick<
        MessageService,
        "verifyUserTopicParticipation" | "getTopicMessages" | "postMessage" | "deleteMessage"
    > = {
        verifyUserTopicParticipation: async (userId, topicId) => {
            if (userId === USER_99) {
                markNonParticipantCheckStarted();
                await nonParticipantCheck;
            }
            if (topicId !== 7 || (userId !== USER_10 && userId !== USER_20)) {
                throw new Error("FORBIDDEN_NOT_PARTICIPANT");
            }
        },
        getTopicMessages: async (_topicId, userId) => {
            if (userId !== USER_10 && userId !== USER_20) {
                throw new Error("FORBIDDEN_NOT_PARTICIPANT");
            }
            return [];
        },
        postMessage: async (topicId, senderId, content, _tenantId, senderName, replyToMessageId) => {
            if (topicId !== 7 || (senderId !== USER_10 && senderId !== USER_20)) {
                throw new Error("FORBIDDEN_NOT_PARTICIPANT");
            }
            const replyTarget = replyToMessageId === undefined
                ? undefined
                : storedMessages.get(replyToMessageId);
            if (replyToMessageId !== undefined && (!replyTarget || replyTarget.topicId !== topicId)) {
                throw new Error("MESSAGE_NOT_FOUND");
            }
            const message: MessageDTO = {
                id: storedMessages.size + 1,
                topicId,
                senderId,
                senderName: senderName ?? null,
                content: content.trim(),
                isDeleted: false,
                createdAt: new Date().toISOString(),
                replyTo: replyTarget
                    ? {
                        id: replyTarget.id,
                        senderId: replyTarget.senderId,
                        content: replyTarget.content,
                        isDeleted: replyTarget.isDeleted,
                    }
                    : null,
            };
            storedMessages.set(message.id, message);
            return message;
        },
        deleteMessage: async (messageId, userId, tenantId) => {
            deleteCall = { messageId, userId, tenantId };
            const message = storedMessages.get(messageId);
            if (!message || tenantId !== TENANT_ID) {
                throw new Error("MESSAGE_NOT_FOUND");
            }
            if (message.senderId !== userId) {
                throw new Error("FORBIDDEN_NOT_AUTHOR");
            }
            return { ...message, content: "", isDeleted: true };
        },
    };
    const io = attachChatSocketServer(server, (error) => {
        assert.fail(`Unexpected socket error: ${String(error)}`);
    }, messages);
    const clients: ChatSocketClient[] = [];

    t.after(async () => {
        clients.forEach((client) => client.disconnect());
        await new Promise<void>((resolve) => io.close(() => resolve()));
    });

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}`;

    const invalidTokenClient = createSocketClient(url, {
        auth: { token: "invalid-token" },
        autoConnect: false,
        reconnection: false,
    }) as ChatSocketClient;
    const sender = createClient(url, USER_10);
    const recipient = createClient(url, USER_20);
    const nonParticipant = createClient(url, USER_99);
    clients.push(invalidTokenClient, sender, recipient, nonParticipant);

    await assert.rejects(connect(invalidTokenClient), /UNAUTHORIZED/);
    await Promise.all([connect(sender), connect(recipient), connect(nonParticipant)]);

    const senderJoined = waitForRoomJoined(sender);
    const recipientJoined = waitForRoomJoined(recipient);
    sender.emit("join_topic", { topicId: 7 });
    recipient.emit("join_topic", { topicId: 7 });
    assert.deepEqual(await senderJoined, { topicId: 7, history: [] });
    assert.deepEqual(await recipientJoined, { topicId: 7, history: [] });

    const senderMessage = waitForMessage(sender);
    const recipientMessage = waitForMessage(recipient);
    sender.emit("send_message", { topicId: 7, content: "Bonjour du test" });
    const sentMessage = await senderMessage;
    assert.deepEqual(await recipientMessage, sentMessage);
    assert.equal(sentMessage.content, "Bonjour du test");
    assert.equal(sentMessage.senderId, USER_10);

    const senderReply = waitForMessage(sender);
    const recipientReply = waitForMessage(recipient);
    recipient.emit("send_message", {
        topicId: 7,
        content: "Réponse citée",
        replyToMessageId: sentMessage.id,
    });
    const repliedMessage = await senderReply;
    assert.deepEqual(await recipientReply, repliedMessage);
    assert.deepEqual(repliedMessage.replyTo, {
        id: sentMessage.id,
        senderId: sentMessage.senderId,
        content: sentMessage.content,
        isDeleted: false,
    });

    const senderDeletion = waitForDeletion(sender);
    const recipientDeletion = waitForDeletion(recipient);
    sender.emit("delete_message", { topicId: 7, messageId: sentMessage.id });
    assert.deepEqual(await senderDeletion, { topicId: 7, messageId: sentMessage.id });
    assert.deepEqual(await recipientDeletion, { topicId: 7, messageId: sentMessage.id });
    assert.deepEqual(deleteCall, { messageId: sentMessage.id, userId: USER_10, tenantId: TENANT_ID });

    const joinError = waitForError(nonParticipant);
    let nonParticipantReceivedMessage = false;
    const recordNonParticipantMessage = () => {
        nonParticipantReceivedMessage = true;
    };
    nonParticipant.on("new_message", recordNonParticipantMessage);
    nonParticipant.emit("join_topic", { topicId: 7 });
    await nonParticipantCheckStarted;

    try {
        const roomSockets = await io.in("topic_7").fetchSockets();
        assert.equal(roomSockets.some(({ id }) => id === nonParticipant.id), false);

        const senderBroadcast = waitForMessage(sender);
        const recipientBroadcast = waitForMessage(recipient);
        const noNonParticipantBroadcast = expectNoMessage(nonParticipant);
        sender.emit("send_message", { topicId: 7, content: "Pendant le contrôle d'accès" });
        await Promise.all([senderBroadcast, recipientBroadcast, noNonParticipantBroadcast]);
        assert.equal(nonParticipantReceivedMessage, false);
    } finally {
        nonParticipant.off("new_message", recordNonParticipantMessage);
        rejectNonParticipantCheck(new Error("FORBIDDEN_NOT_PARTICIPANT"));
    }

    assert.equal((await joinError).code, "FORBIDDEN_NOT_PARTICIPANT");

    const sendError = waitForError(nonParticipant);
    nonParticipant.emit("send_message", { topicId: 7, content: "Non autorisé" });
    assert.equal((await sendError).code, "FORBIDDEN_NOT_PARTICIPANT");
    assert.equal(storedMessages.size, 3);
});
