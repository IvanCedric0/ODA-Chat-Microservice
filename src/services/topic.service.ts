import type { CreateTopicInput, TopicDTO, TopicParticipantInput, TopicSummaryDTO } from "../../shared/contracts.js";
import { Prisma, type Topic, type TopicParticipant } from "../generated/prisma/client.js";
import { TopicRepository, topicRepository } from "../repositories/topic.repo.js";
import { isUuid } from "./auth.service.js";
import { toTopicDTO, toTopicSummaryDTO } from "./mapper.js";

export class TopicService {
    public onParticipantRemoved?: ((topicId: number, userId: string) => Promise<void> | void) | undefined;

    constructor(private repo: TopicRepository = topicRepository){}

    async isParticipant(topicId: number, userId: string): Promise<TopicParticipant | null> {
        return this.repo.isParticipant(topicId, userId.toLowerCase())
    }

    async ensureParticipant(topicId: number, userId: string, tenantId?: string): Promise<void> {
        const topic = await this.repo.findTopicById(topicId, tenantId)
        if (!topic || (tenantId && topic.tenantId !== tenantId)) {
            throw new Error('TOPIC_NOT_FOUND')
        }

        const isMember = await this.repo.isParticipant(topicId, userId.toLowerCase())
        if (!isMember) {
            throw new Error('FORBIDDEN_NOT_PARTICIPANT')
        }
    }

    private normalizeParticipant(participants: TopicParticipantInput[]): {userId: string, displayName?: string}[] {
        
        return participants.map(({userId, displayName}) => {
            if (!isUuid(userId)) {
                throw new Error('INVALID_PARTICIPANT_ID')
            }
            if(displayName == null) {
                return {userId: userId.toLowerCase()}
            }
            if (typeof displayName !== 'string' ||  !displayName.trim()) {
                throw new Error('INVALID_DISPLAY_NAME')
            }
            return {userId: userId.toLowerCase(), displayName: displayName.trim()}
        })
    }
    
    private normalizeExternalRef(externalRef?:string) {
        if (!externalRef || externalRef?.trim().length < 1) return undefined
        return externalRef.trim()
    }

    private async mergeParticipantsAndReturn(foundTopic: Topic, participants: TopicParticipantInput[]){
        await this.repo.addParticipants(foundTopic.id, participants)
            const updatedTopic = await this.repo.findTopicByIdWithParticipants(foundTopic.id, foundTopic.tenantId)
            if (!updatedTopic) {
                throw new Error('TOPIC_NOT_FOUND')
            }
        return {topic: toTopicDTO(updatedTopic), created: false}

    }

    async createTopic(body: CreateTopicInput): Promise<{topic: TopicDTO, created: boolean}> {
        if (!body.title?.trim() || !body.serviceName?.trim()) {
            throw new Error('TITLE_OR_SERVICE_NAME_MISSING')
        }
        if (!isUuid(body.tenantId)) {
            throw new Error('INVALID_TENANT_ID')
        }
        if (!Array.isArray(body.participants) || body.participants.length === 0) {
            throw new Error('PARTICIPANTS_REQUIRED')
        }
        
        
        const normalizedParticipants: TopicParticipantInput[] = this.normalizeParticipant(body.participants)
        const normalizedExternalRef = this.normalizeExternalRef(body.externalRef)
        
        const normalizedBody = {
            ...body,
            tenantId: body.tenantId.toLowerCase(),
            serviceName: body.serviceName.trim().toLowerCase(),
            title: body.title.trim(),
            participants: normalizedParticipants,
            externalRef: normalizedExternalRef
        }

        if(!normalizedExternalRef){
            const created = await this.repo.createTopicWithParticipants(normalizedBody)
            return {topic: toTopicDTO(created), created: true}
        }
        const foundTopic = await this.repo.findByExternalRef(normalizedBody.tenantId, normalizedBody.serviceName, normalizedExternalRef)
        if (foundTopic) {
            return await this.mergeParticipantsAndReturn(foundTopic, normalizedParticipants)
        } else {
            try{ 
                const createdTopic = await this.repo.createTopicWithParticipants(normalizedBody)
                return {topic: toTopicDTO(createdTopic), created: true}
            } catch(err: unknown) {
                // Prisma P2002 (concurrent request won the race!)
                if(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
                    // Race condition: re-fetch by (tenantId, serviceName, externalRef) & merge participants
                    const foundTopic = await this.repo.findByExternalRef(normalizedBody.tenantId, normalizedBody.serviceName, normalizedExternalRef)
                    if (!foundTopic) {
                        throw new Error('TOPIC_NOT_FOUND')
                    }
                return await this.mergeParticipantsAndReturn(foundTopic, normalizedParticipants)
                }
                throw err
            }
        }

    }

    async getUserTopics(userId: string, tenantId: string, serviceName?: string, displayName?: string): Promise<TopicSummaryDTO[]> {
        const normalizedUserId = userId.toLowerCase()
        const normalizedTenantId = tenantId.toLowerCase()
        const normalizedServiceName = serviceName?.trim().toLowerCase() || undefined

        const nextDisplayName = typeof displayName === 'string' ? displayName.trim() : '';
        if (nextDisplayName){
           await this.repo.updateParticipantDisplayName(normalizedUserId, nextDisplayName) 
        }

        const topics = (await this.repo.findTopicsForUser(normalizedUserId, normalizedTenantId, normalizedServiceName))
        
        const getActivityTime = (topic: (typeof topics)[number]) => 
            (topic.messages[0]?.createdAt ?? topic.createdAt).getTime()
        
        topics.sort((a, b) => {
            const diff = getActivityTime(b) - getActivityTime(a)
            return diff !== 0 ? diff: b.id - a.id
        })

        return topics.map((topic) => toTopicSummaryDTO(topic))
    }
    
    async getTopicById(topicId: number, userId: string, tenantId?: string): Promise<TopicDTO> {
        const normalizedUserId = userId.toLowerCase()
        const topic = await this.repo.findTopicByIdWithParticipants(topicId, tenantId)
        if (!topic || (tenantId && topic.tenantId !== tenantId)) {
            throw new Error('TOPIC_NOT_FOUND')
        }
        
        if (!topic.participants.some((p) => p.userId === normalizedUserId)) {
            throw new Error('FORBIDDEN_NOT_PARTICIPANT')
        }
        return toTopicDTO(topic)
    }
    
    async addParticipants(topicId: number, participants: TopicParticipantInput[], tenantId?: string): Promise<TopicDTO> {
        if (!Array.isArray(participants) || participants.length === 0) {
            throw new Error('PARTICIPANTS_REQUIRED')
        }
        const normalizedParticipants =  this.normalizeParticipant(participants)
        const topic = await this.repo.findTopicByIdWithParticipants(topicId, tenantId)
        if (!topic || (tenantId && topic.tenantId !== tenantId)) {
            throw new Error('TOPIC_NOT_FOUND')
        }
 
        await this.repo.addParticipants(topicId, normalizedParticipants)

        const updatedTopic = await this.repo.findTopicByIdWithParticipants(topicId, tenantId)
        if (!updatedTopic) {
            throw new Error('TOPIC_NOT_FOUND')
        }

        return toTopicDTO(updatedTopic)
    }

    async removeParticipant(topicId: number, userId: string, tenantId?: string): Promise<TopicDTO> {
        if (!isUuid(userId)) {
            throw new Error('INVALID_USER_ID')
        }
        const normalizedUserId = userId.toLowerCase()

        const topic = await this.repo.findTopicByIdWithParticipants(topicId, tenantId)
        if (!topic || (tenantId && topic.tenantId !== tenantId)) {
            throw new Error('TOPIC_NOT_FOUND')
        }

        await this.repo.deleteParticipant(topicId, normalizedUserId)
        await this.onParticipantRemoved?.(topicId, normalizedUserId)

        const updatedTopic = await this.repo.findTopicByIdWithParticipants(topicId, tenantId)
        if (!updatedTopic) {
            throw new Error('TOPIC_NOT_FOUND')
        }

        return toTopicDTO(updatedTopic)
    }

}
export const topicService = new TopicService()
