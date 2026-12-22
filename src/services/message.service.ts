import type { MessageDTO } from "../../shared/contracts.js";
import type { TopicParticipant } from "../generated/prisma/client.js";
import { messageRepository } from "../repositories/message.repo.js";
import { topicRepository } from "../repositories/topic.repo.js";
import { toMessageDTO } from "./mapper.js";

export class MessageService {
    public onMessageDeleted?: ((topicId: number, messageId: number) => Promise<void> | void) | undefined;

    constructor(private messageRepo = messageRepository, private topicRepo = topicRepository) {}

    async verifyUserTopicParticipation(userId: string, topicId: number, tenantId?: string): Promise<TopicParticipant | void> {
        const normalizedUserId = userId.toLowerCase();
        const topic = await this.topicRepo.findTopicById(topicId, tenantId);
        if (!topic || (tenantId && topic.tenantId !== tenantId)) {
            throw new Error("TOPIC_NOT_FOUND");
        }

        const member = await this.topicRepo.isParticipant(topicId, normalizedUserId);
        if (!member) {
            throw new Error("FORBIDDEN_NOT_PARTICIPANT");
        }
        return member
    }

    async getTopicMessages(
        topicId: number,
        userId: string,
        limit: number,
        cursor?: number,
        tenantId?: string,
        displayName?: string
    ): Promise<MessageDTO[]> {
        
        const user = await this.verifyUserTopicParticipation(userId, topicId, tenantId);
        const normalizedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 50;
        const safeLimit = Math.min(Math.max(normalizedLimit, 1), 100);
       
        const nextDisplayName = typeof displayName === 'string' ? displayName.trim() : '';
        if (nextDisplayName && nextDisplayName !== user?.displayName){
           await this.topicRepo.updateParticipantDisplayName(userId.toLowerCase(), nextDisplayName) 
        }

        const messages = await this.messageRepo.findMessagesByTopic({
            topicId,
            limit: safeLimit,
            beforeId: cursor,
        });

        return messages.map((message) => toMessageDTO(message));
    }

    async postMessage(
        topicId: number,
        senderId: string,
        content: string,
        tenantId?: string,
        senderName?: string,
        replyToMessageId?: number,
    ): Promise<MessageDTO> {
        const trimmedContent = content.trim();
        if (!trimmedContent) {
            throw new Error("EMPTY_MESSAGE");
        }

        const normalizedSenderId = senderId.toLowerCase();
        await this.verifyUserTopicParticipation(normalizedSenderId, topicId, tenantId);

        if (replyToMessageId !== undefined) {
            if (!Number.isSafeInteger(replyToMessageId) || replyToMessageId <= 0) {
                throw new Error("MESSAGE_NOT_FOUND");
            }

            const replyTarget = await this.messageRepo.findMessageById(replyToMessageId);
            if (!replyTarget || replyTarget.topicId !== topicId) {
                throw new Error("MESSAGE_NOT_FOUND");
            }
        }

        const message = await this.messageRepo.createMessage({
            topicId,
            senderId: normalizedSenderId,
            content: trimmedContent,
            ...(senderName === undefined ? {} : {senderName}),
            ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
        });

        return toMessageDTO(message);
    }

    async deleteMessage(messageId: number, userId: string, tenantId?: string): Promise<MessageDTO> {
        const message = await this.messageRepo.findMessageById(messageId);
        if (!message) {
            throw new Error("MESSAGE_NOT_FOUND");
        }

        if (tenantId !== undefined) {
            const topic = await this.topicRepo.findTopicById(message.topicId, tenantId);
            if (!topic || topic.tenantId !== tenantId) {
                throw new Error("MESSAGE_NOT_FOUND");
            }
        }

        if (message.senderId !== userId.toLowerCase()) {
            throw new Error("FORBIDDEN_NOT_AUTHOR");
        }

        const updatedMessage = await this.messageRepo.softDeleteMessage(messageId);
        const dto = toMessageDTO(updatedMessage);
        await this.onMessageDeleted?.(dto.topicId, dto.id);
        return dto;
    }
}

export const messageService = new MessageService();