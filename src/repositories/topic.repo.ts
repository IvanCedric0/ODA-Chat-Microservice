import type { PrismaClient } from "../generated/prisma/client.js";
import {prisma} from "../config/prisma.js"
import type { CreateTopicInput, TopicParticipantInput } from "../../shared/contracts.js";

// Add findTopicsByServiceName for sercices calling

export class TopicRepository {
    constructor(private db: PrismaClient = prisma){}

    private async fillMissingParticipantDisplayNames(topicId: number, participants: TopicParticipantInput[]) {
        for (const participant of participants) {
            await this.db.topicParticipant.updateMany({
                where: {topicId, userId: participant.userId, displayName: null},
                data: {displayName: participant.displayName!.trim()},
            })
        }
    }

    async createTopicWithParticipants(body: CreateTopicInput) {
        return this.db.topic.create({
            data: {
                serviceName: body.serviceName,
                title: body.title,
                tenantId: body.tenantId,
                externalRef: body.externalRef ?? null,
                participants: {
                    create: (body.participants ?? []).map(({userId, displayName}) => ({
                        userId: userId, displayName: displayName ?? null
                    })) 
                }
            },
            include: {
                participants: true
            }
        })
    }

    async findTopicsForUser(userId: string, tenantId: string, serviceName?: string){
        return this.db.topic.findMany({
            where: serviceName ? {tenantId, participants: {some: {userId}}, serviceName: {equals: serviceName, mode: 'insensitive'}} : {tenantId, participants: {some: {userId}}},
            include: {
                participants: true,
                messages: {
                    orderBy: {id: 'desc'},
                    take: 1,
                    include: {
                        replyToMessage: {
                            select: {
                                id: true,
                                senderId: true,
                                content: true,
                                isDeleted: true
                            }
                        }
                    }
                }
            },
        })
    }

    async findTopicById(id: number, tenantId?: string) {
        return this.db.topic.findFirst({
            where: tenantId ? { id, tenantId } : { id }
        })
    }

    async findTopicByIdWithParticipants(id: number, tenantId?: string) {
        return this.db.topic.findFirst({
            where: tenantId ? { id, tenantId } : { id },
            include: {
                participants: true
            } 
        })
    }


    async isParticipant(topicId: number, userId: string) {
        const participant = await this.db.topicParticipant.findUnique({
            where: {
                topicId_userId: {topicId, userId}
            }
        })
        return participant 
    }

    async addParticipants(topicId: number, participants: TopicParticipantInput[]){
        const addedParticipants = await  this.db.topicParticipant.createMany({
            data: (participants ?? []).map(({userId, displayName}) => ({
                topicId, userId: userId, displayName: displayName ?? null
            })), 
            skipDuplicates: true, // PostgreSQL ignore silencieusement les doublons (ON CONFLICT DO NOTHING) ! 
        })
        const namedParticipants = (participants ?? []).filter((p) => p.displayName?.trim())
        await this.fillMissingParticipantDisplayNames(topicId, namedParticipants)

        return addedParticipants
        
    }

    async deleteParticipant(topicId: number, userId: string){
        return this.db.topicParticipant.deleteMany({
            where: {
                topicId,
                userId
            }
        })
    }

async updateParticipantDisplayName(userId: string ,displayName: string){
    return this.db.topicParticipant.updateMany({
        where: { userId, OR: [{displayName: null}, {displayName: {not: displayName}}] },
        data: {displayName},
    })
}

async findByExternalRef(tenantId: string, serviceName: string, externalRef:string){
    return this.db.topic.findUnique({
        where: {tenantId_serviceName_externalRef: {tenantId, serviceName, externalRef}},
        include: {participants: true}
    })
}

}
export  const topicRepository = new TopicRepository()
