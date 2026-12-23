export const replyToSchema = {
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

export const messageSchema = {
    type: "object",
    properties: {
        id: { type: "integer" },
        topicId: { type: "integer" },
        senderId: { type: "string", format: "uuid" },
        senderName: {type: ['string', 'null']},
        content: { type: "string" },
        isDeleted: { type: "boolean" },
        createdAt: { type: "string" },
        replyTo: replyToSchema,
    },
};
