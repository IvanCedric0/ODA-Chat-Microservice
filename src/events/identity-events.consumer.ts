import amqp, { type Channel, type ChannelModel, type ConsumeMessage } from "amqplib";
import { env } from "../config/env.js";
import { isUuid } from "../services/auth.service.js";
import type { ChatServer } from "../sockets/socket.handler.js";

interface IdentityEventEnvelope {
    type?: unknown;
    payload?: Record<string, unknown>;
}
const events = ['identity.session_revoked', 'identity.user_disabled', 'identity.user_membership_changed']
const exchange = 'odc.events'

async function handleSessionRevoked(io:ChatServer, payload: Record<string, unknown>) {
    if(!isUuid(payload.session_id)) return
    const revokedSessionId = payload.session_id.toLowerCase()

    const sockets = await io.fetchSockets() 
    for(const socket of sockets){
        if(socket.data.sessionId === revokedSessionId){
            socket.emit("error_event", {
                code: "SESSION_REVOKED",
                message: "Votre session a été révoquée"
            })
            socket.disconnect(true)
        }
    }
}

async function disconnectUserSocket(io:ChatServer, userId: string, code: string, message: string) {
    const  sockets = await io.fetchSockets()

    for(const socket of sockets){
        if(socket.data.userId === userId){
            socket.emit("error_event", {code: code, message: message})
            socket.disconnect(true)
        }
    }
}

async function handleUserDisabled(io:ChatServer, payload: Record<string, unknown>) {
    if(!isUuid(payload.user_id)) return

    const disabledUserId = payload.user_id.toLowerCase()
    const code = "USER_DISABLED"
    const msg = "Vous avez été déconnecté"
    await disconnectUserSocket(io, disabledUserId, code, msg )
}

async function handleMembershipChanged(io:ChatServer, payload: Record<string, unknown>) {
    if(!isUuid(payload.user_id)) return
    if(payload.membership !== 'VISITOR') return

    const membershipChangedUserId = payload.user_id.toLowerCase()
    const code = "USER_MEMBERSHIP_CHANGED"
    const msg = "Vous n'avez plus accès au salon"
    await disconnectUserSocket(io, membershipChangedUserId, code, msg )
 
}

export async function startIdentityEventsConsumer(
    io: ChatServer, 
    log?: { info: (msg: string) => void; warn: (msg: string) => void; error: (err: unknown, msg?: string) => void },
){
    if (!env.rabbitmqUrl){
        return null
    }

    const connect: ChannelModel = await amqp.connect(env.rabbitmqUrl)
    connect.on("error", (err) => log?.error(err, "RabbitMQ connection error"))
    const channel: Channel =  await connect.createChannel()
    channel.on("error", (err) => log?.error(err, "RabbitMQ channel connection error"))

    await channel.assertExchange(exchange, 'topic', {
        durable: true
    })

    const q = await channel.assertQueue('chat.identity-events', {durable: true})

    for (const event of events) {
        await channel.bindQueue(q.queue, exchange, event)
    }

    await channel.consume(q.queue, async (msg: ConsumeMessage | null) => {
        if (!msg) return

        let event: IdentityEventEnvelope

        try{
            event = JSON.parse(msg.content.toString("utf8")) as IdentityEventEnvelope
        }catch(err: any){
            log?.error(err, 'Invalid JSON format from RabbitMQ, dropping message')
            channel.nack(msg,false, false)
            return 
        }

        try{ 
            const eventType = typeof event.type === 'string' ? event.type : msg.fields.routingKey
            const payload = event.payload ?? {}

            if (eventType === 'identity.session_revoked') {
                await handleSessionRevoked(io, payload)
            } else if(eventType === 'identity.user_disabled'){
                await handleUserDisabled(io, payload)
            }else if (eventType === 'identity.user_membership_changed'){
                await handleMembershipChanged(io, payload)
            }
            channel.ack(msg)
        }catch(err: any){
            log?.error(err, 'Failed to process identity event')
            channel.nack(msg, false, true)
        }
         
    })
    
    return {
        close: async () => {
            await channel.close().catch(() => undefined)
            await connect.close().catch(() => undefined)
        }
    }
}