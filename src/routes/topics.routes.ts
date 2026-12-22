import { type FastifyPluginAsync, type RouteShorthandOptions } from "fastify"
import type { CreateTopicInput, TopicDTO, TopicSummaryDTO } from "../../shared/contracts.js"
import { topicService } from "../services/topic.service.js"
import { isUuid } from "../services/auth.service.js"
import { requireServiceAuth, requireUserAuth} from "../hooks/auth.hooks.js"
import { messageSchema } from "./shared-schemas.js"

function resolveOptionalTenantHeader(headerValue: string | string[] | undefined): string | undefined {
    if (headerValue === undefined) return undefined;
    if (typeof headerValue !== 'string' || !isUuid(headerValue.trim())) {
        throw new Error('INVALID_TENANT_ID');
    }
    return headerValue.trim().toLowerCase();
}

const participantInputSchema = {
    type: 'array',
    minItems: 1,
    items: {
        type: 'object',
        required: ['userId'],
        properties: {
            userId: { type: 'string', format: 'uuid' },
            displayName: { type: 'string' },
        },
    },
}

export const topicRoutes: FastifyPluginAsync = async (fastify, _options) => {
 
    const topicResponseSchema = {
        type: 'object',
        properties: {
            id: {type: 'integer'},
            tenantId: {type: 'string', format: 'uuid'},
            serviceName: {type: 'string'},
            title: {type: 'string'},
            externalRef: {type: ['string', 'null']},
            participants: {type: 'array', items: {type: 'object', properties: {
                userId: {type: 'string', format: 'uuid'},
                displayName: {type: ['string', 'null']} 
            }}}
        }
    }

    const createTopicOpts: RouteShorthandOptions = {
        preHandler: requireServiceAuth,
        schema: {
            description: 'Crée un salon privé',
            tags: ['Topics'],
            security: [
                {serviceApiKey: []}
            ],
            body: {
                type: 'object',
                required: ['serviceName', 'title', 'participants'],
                properties: {
                   tenantId: {type: 'string', format: 'uuid'},
                   serviceName: {type: 'string', minLength: 1},
                   title: {type: 'string', minLength: 1},
                   externalRef: {type: 'string', minLength: 1, maxLength: 128},
                   participants: participantInputSchema
                }
            },
            response: {
                201: topicResponseSchema,
                200: topicResponseSchema
            }
        }
    }
    
    fastify.post<{Body: Omit<CreateTopicInput, 'tenantId'> & { tenantId?: string }; Reply: TopicDTO | {error: string}}>('/',createTopicOpts ,async (req, res) => {
        try {
            const headerTenant = resolveOptionalTenantHeader(req.headers['x-tenant-id'])
            const bodyTenant = req.body.tenantId?.trim().toLowerCase()

            if (headerTenant && bodyTenant && headerTenant !== bodyTenant) {
                return res.code(400).send({ error: 'TENANT_ID_MISMATCH' })
            }

            const tenantId = headerTenant ?? bodyTenant
            if (!tenantId) {
                return res.code(400).send({ error: 'TENANT_ID_REQUIRED' })
            }

            const {topic, created} = await topicService.createTopic({
                ...req.body,
                tenantId,
            })
            return res.code(created ? 201 : 200).send(topic)
        } catch (err: any) {
            fastify.log.error(err, "Error creating topic")
            return res.code(400).send({error: err.message})
        }
    })

    const topicSummaryResponseSchema = {
        type: 'object',
        properties: {
        ...topicResponseSchema.properties,
        lastMessage: {anyOf: [messageSchema, {type: 'null'}]}
        }
    }

    const GetTopicsOpts: RouteShorthandOptions = {
        preHandler: requireUserAuth,
        schema: {
            description: 'Retourne la liste des salons auquels un utilisateur a accès',
            tags: ['Topics'],
            security: [{bearerAuth: []}],
            querystring: {
                type: 'object',
                properties: {
                    serviceName: {type: 'string', minLength: 1}
                }
            },
            response: {
                200: {
                    type: "array",
                    items: topicSummaryResponseSchema
                }
            }
        }
    }

    fastify.get<{
        Querystring: {serviceName?: string};
        Reply: TopicSummaryDTO[] | {error: string}
    }>('/', GetTopicsOpts, async (req, res) => {
       const userId = req.userId!
       const tenantId = req.authUser?.tenantId!
       const serviceName = req.query.serviceName 
       const displayName = req.authUser?.displayName

       try {
            const topics = await topicService.getUserTopics(userId, tenantId, serviceName, displayName)
            return  res.code(200).send(topics)
       } catch (err: any) {
            fastify.log.error(err, 'Error retrieving topics')
            return res.code(500).send({error: 'INTERNAL_SERVER_ERROR'})
       }

    })

    const AddParticpantsOpts: RouteShorthandOptions = {
        preHandler: requireServiceAuth,
        schema: {
            description: "Ajoute une liste d'identifiants à la liste des membres autorisés du salon",
            tags: ['Topics'],
            security: [
                {serviceApiKey: []}
            ],
            params: {
                type: 'object',
                required: ['topicId'],
                properties: {
                    topicId: {type: 'integer', minimum: 1}
                }
            },
            body: {
                type: 'object',
                required: ['participants'],
                properties: {
                    participants: participantInputSchema
                }
            },
            response: {
                200: topicResponseSchema
            }
        }
    }

    fastify.post<{Params: {topicId: string}; Body: {participants: {userId: string, displayName?:string }[]}; Reply: TopicDTO | {error: string}}>('/:topicId/participants', AddParticpantsOpts, async (req, res) => {
        const topicId = Number(req.params.topicId)
        const {participants} = req.body

        try {
            const tenantId = resolveOptionalTenantHeader(req.headers['x-tenant-id'])
            const topic = await topicService.addParticipants(topicId, participants, tenantId)
            return res.code(200).send(topic)
        } catch (err: any) {
            fastify.log.error(err, "Error adding participants to topic")
            const status = err.message === "TOPIC_NOT_FOUND" ? 404 : 400;
            return res.code(status).send({error: err.message})
        }
    })

    const DeleteParticpantsOpts: RouteShorthandOptions = {
        preHandler: requireServiceAuth,
        schema: {
            description: "Supprime un participant à la liste des membres autorisés du salon",
            tags: ['Topics'],
            security: [
                {serviceApiKey: []}
            ],
            params: {
                type: 'object',
                required: ['topicId', 'userId'],
                properties: {
                    topicId: {type: 'integer', minimum: 1},
                    userId: {type: 'string', format: 'uuid'}
                }
            },
            response: {
                200: topicResponseSchema
            }
        }
    }

    fastify.delete<{Params: {topicId: string, userId: string}; Reply: TopicDTO | {error: string}}>('/:topicId/participants/:userId', DeleteParticpantsOpts, async (req, res) => {
        const topicId = Number(req.params.topicId)
        const userId = req.params.userId

        try {
            const tenantId = resolveOptionalTenantHeader(req.headers['x-tenant-id'])
            const topic = await topicService.removeParticipant(topicId, userId, tenantId)
            return res.code(200).send(topic)
        } catch (err: any) {
            fastify.log.error(err, "Error removing participants from topic")
            const status = err.message === "TOPIC_NOT_FOUND" ? 404 : 400;
            return res.code(status).send({error: err.message})
        }
    })

}