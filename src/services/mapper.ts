import type{ Topic, TopicParticipant, Message } from "../generated/prisma/client.js";
import type { TopicDTO, MessageDTO, TopicSummaryDTO } from "../../shared/contracts.js";

type TopicWithParticipants = Topic & {participants: TopicParticipant[]}
type MessageWithReply = Message & {
    replyToMessage: Pick<Message, "id" | "senderId" | "content" | "isDeleted"> | null;
}

type TopicWithLastMessage = TopicWithParticipants & {messages: MessageWithReply[]}

export function toTopicDTO(topic: TopicWithParticipants): TopicDTO {
    return {
        id: topic.id,
        tenantId: topic.tenantId,
        serviceName: topic.serviceName,
        title: topic.title,
        externalRef: topic.externalRef ?? null,
        participants: topic.participants.map((p) => ({userId: p.userId, displayName: p.displayName ?? null})) ?? []
    }
}

export function toTopicSummaryDTO(topic: TopicWithLastMessage) : TopicSummaryDTO {
    return {
        id: topic.id,
        tenantId: topic.tenantId,
        serviceName: topic.serviceName,
        title: topic.title,
        externalRef: topic.externalRef ?? null,
        participants: topic.participants.map((p) => ({userId: p.userId, displayName: p.displayName ?? null})) ?? [],
        lastMessage: topic.messages[0] ? toMessageDTO(topic.messages[0]) : null
    }
}

export function toMessageDTO(message: MessageWithReply): MessageDTO {
    return {
        id: Number(message.id),
        topicId: message.topicId,
        senderId: message.senderId,
        senderName: message.senderName ?? null,
        content: message.isDeleted ? '' : message.content,
        isDeleted: message.isDeleted,
        createdAt: message.createdAt.toISOString(),
        replyTo: message.replyToMessage
            ? {
                id: Number(message.replyToMessage.id),
                senderId: message.replyToMessage.senderId,
                content: message.replyToMessage.isDeleted ? '' : message.replyToMessage.content,
                isDeleted: message.replyToMessage.isDeleted,
            }
            : null,
    }
}