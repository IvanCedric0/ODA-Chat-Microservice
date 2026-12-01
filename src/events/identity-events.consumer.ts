import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";
import { env } from "../config/env.js";
import {
    clearUserMembershipRevocation,
    isUuid,
    revokeSession,
    revokeUser,
    revokeUserMembership,
} from "../services/auth.service.js";
import type { ChatServer } from "../sockets/socket.handler.js";

interface IdentityEventEnvelope {
    type?: unknown;
    payload?: Record<string, unknown>;
}

type ConsumerLogger = {
    info: (msg: string) => void;
    warn: (obj: unknown, msg?: string) => void;
    error: (err: unknown, msg?: string) => void;
};

const events = ['identity.session_revoked', 'identity.user_disabled', 'identity.user_membership_changed']
const exchange = 'odc.events'
const RETRY_DELAY_MS = 5000

async function revokeAndDisconnect(persistPromise: Promise<void>, disconnect: () => Promise<void>) {
    try {
        await disconnect()
    } finally {
        await persistPromise
    }
}

async function handleSessionRevoked(io: ChatServer, payload: Record<string, unknown>) {
    if (!isUuid(payload.session_id)) return
    const revokedSessionId = payload.session_id.toLowerCase()

    await revokeAndDisconnect(revokeSession(revokedSessionId), async () => {
        const sockets = await io.fetchSockets()
        for (const socket of sockets) {
            if (socket.data.sessionId === revokedSessionId) {
                socket.emit("error_event", {
                    code: "SESSION_REVOKED",
                    message: "Votre session a été révoquée"
                })
                socket.disconnect(true)
            }
        }
    })
}

async function disconnectUserSocket(io: ChatServer, userId: string, code: string, message: string) {
    const sockets = await io.fetchSockets()

    for (const socket of sockets) {
        if (socket.data.userId === userId) {
            socket.emit("error_event", { code, message })
            socket.disconnect(true)
        }
    }
}

async function handleUserDisabled(io: ChatServer, payload: Record<string, unknown>) {
    if (!isUuid(payload.user_id)) return
    const userId = payload.user_id.toLowerCase()
    await revokeAndDisconnect(
        revokeUser(userId),
        () => disconnectUserSocket(io, userId, "USER_DISABLED", "Vous avez été déconnecté"),
    )
}

async function handleMembershipChanged(io: ChatServer, payload: Record<string, unknown>) {
    if (!isUuid(payload.user_id)) return
    const userId = payload.user_id.toLowerCase()
    if (payload.membership === 'ACADEMICIAN') {
        await clearUserMembershipRevocation(userId)
        return
    }
    if (payload.membership !== 'VISITOR') return
    await revokeAndDisconnect(
        revokeUserMembership(userId),
        () => disconnectUserSocket(io, userId, "USER_MEMBERSHIP_CHANGED", "Vous n'avez plus accès au salon"),
    )
}

function getOrderingKey(eventType: string, payload: Record<string, unknown>): string | null {
    if (eventType === 'identity.user_membership_changed' && isUuid(payload.user_id)) {
        return `membership:${payload.user_id.toLowerCase()}`
    }
    return null
}

function enqueueByKey(
    queues: Map<string, Promise<void>>,
    key: string | null,
    task: () => Promise<void>,
): Promise<void> {
    if (!key) return task()
    const previous = queues.get(key) ?? Promise.resolve()
    const tracked = previous
        .catch(() => undefined)
        .then(task)
        .finally(() => {
            if (queues.get(key) === tracked) {
                queues.delete(key)
            }
        })
    queues.set(key, tracked)
    return tracked
}

async function handleMessage(
    io: ChatServer,
    channel: Channel,
    msg: ConsumeMessage,
    queues: Map<string, Promise<void>>,
    log?: ConsumerLogger,
) {

    let eventType: string
    let payload: Record<string, unknown>
    try {
        const parsed: unknown = JSON.parse(msg.content.toString("utf8"))
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Identity event payload must be a JSON object')
        }
        const event = parsed as IdentityEventEnvelope
        eventType = typeof event.type === 'string' ? event.type : msg.fields.routingKey
        payload =
            event.payload !== null && typeof event.payload === 'object' && !Array.isArray(event.payload)
                ? event.payload
                : {}
    } catch (err: unknown) {
        log?.error(err, 'Invalid JSON format from RabbitMQ, dropping message')
        channel.nack(msg, false, false)
        return
    }

    await enqueueByKey(queues, getOrderingKey(eventType, payload), async () => {
        try {
            if (eventType === 'identity.session_revoked') {
                await handleSessionRevoked(io, payload)
            } else if (eventType === 'identity.user_disabled') {
                await handleUserDisabled(io, payload)
            } else if (eventType === 'identity.user_membership_changed') {
                await handleMembershipChanged(io, payload)
            }
            channel.ack(msg)
        } catch (err: unknown) {
            log?.error(err, 'Failed to process identity event')
            channel.nack(msg, false, true)
        }
    })
}

export async function startIdentityEventsConsumer(
    io: ChatServer,
    log?: ConsumerLogger,
    rabbitmqUrl: string | undefined = env.rabbitmqUrl,
) {
    if (!rabbitmqUrl) {
        return null
    }

    let closed = false
    let timer: NodeJS.Timeout | null = null
    let connection: ChannelModel | null = null
    const processingQueues = new Map<string, Promise<void>>()

    const scheduleRetry = () => {
        if (closed || timer) return
        timer = setTimeout(() => {
            timer = null
            void connect()
        }, RETRY_DELAY_MS)
        timer.unref?.()
    }

    const connect = async () => {
        let conn: ChannelModel | null = null
        try {
            conn = await amqp.connect(rabbitmqUrl)
            if (closed) {
                await conn.close().catch(() => undefined)
                return
            }

            const recover = (reason: string) => {
                if (closed || connection !== conn) return
                connection = null
                log?.warn({}, `${reason}; retrying in 5s`)
                void conn?.close().catch(() => undefined)
                scheduleRetry()
            }

            connection = conn
            conn.on("error", (err) => log?.error(err, "RabbitMQ connection error"))
            conn.on("close", () => recover("RabbitMQ connection closed"))

            const channel = await conn.createChannel()
            channel.on("error", (err) => log?.error(err, "RabbitMQ channel connection error"))
            channel.on("close", () => recover("RabbitMQ channel closed"))
            await channel.assertExchange(exchange, 'topic', { durable: true })
            const q = await channel.assertQueue('chat.identity-events', { durable: true })

            for (const event of events) {
                await channel.bindQueue(q.queue, exchange, event)
            }

            await channel.consume(q.queue, (msg) => {
                if (!msg) {
                    recover("RabbitMQ consumer cancelled")
                    return
                }
                void handleMessage(io, channel, msg, processingQueues, log)
            })
            log?.info(`Listening to ${exchange} on queue ${q.queue}`)
        } catch (err: unknown) {
            if (connection === conn) connection = null
            await conn?.close().catch(() => undefined)
            log?.warn(err, "RabbitMQ unavailable; retrying in 5s")
            scheduleRetry()
        }
    }

    await connect()

    return {
        close: async () => {
            closed = true
            if (timer) {
                clearTimeout(timer)
                timer = null
            }
            await connection?.close().catch(() => undefined)
        }
    }
}
