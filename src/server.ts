import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fastifySwagger from "@fastify/swagger";
import fastifySwaggerUi from "@fastify/swagger-ui";
import { Server } from "socket.io";
import { env } from "./config/env.js";
import { healthRoutes } from "./routes/health.routes.js";
import { topicRoutes } from "./routes/topics.routes.js";
import { messageRoutes } from "./routes/messages.routes.js";
import { attachChatSocketServer } from "./socket/chat.socket.js";
import { socketAuthMiddleware } from "./sockets/socket.auth.js";
import { emitMessageDeleted, evictUserFromTopic, registerChathandlers, type ChatServer } from "./sockets/socket.handler.js";
import { topicService } from "./services/topic.service.js";
import { messageService } from "./services/message.service.js";
import { loadRevocations } from "./services/auth.service.js";
import { startIdentityEventsConsumer } from "./events/identity-events.consumer.js";

function toCorsOriginList(origins: readonly string[]): (string | RegExp)[] {
    return origins.map((origin) => {
        if (!origin.includes("*")) return origin;
        const escaped = origin.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^.]+");
        return new RegExp(`^${escaped}$`);
    });
}

export async function buildServer(options: { logger?: boolean; basePath?: string } = {}) {
    const fastify = Fastify({
        logger: options.logger ?? true,
    });

    const rawBase = options.basePath ?? env.basePath;
    const trimmedBase = rawBase.trim().replace(/\/+$/, "");
    const base = !trimmedBase || trimmedBase === "/" ? "" : (trimmedBase.startsWith("/") ? trimmedBase : `/${trimmedBase}`);
    const corsOrigins = toCorsOriginList(env.allowedOrigins);
    const frameAncestors = ["'self'", ...env.allowedOrigins].join(" ");
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const projectRoot = fs.existsSync(path.resolve(__dirname, "../package.json"))
        ? path.resolve(__dirname, "..")
        : path.resolve(__dirname, "../..");
    const publicDir = path.resolve(projectRoot, "public");

    if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
    }

    // Restaure les révocations actives depuis PostgreSQL avant d'accepter des requêtes
    await loadRevocations();

    await fastify.register(fastifyCors, {
        origin: corsOrigins,
        credentials: true,
    });

    await fastify.register(fastifySwagger, {
        openapi: {
            info: {
                title: "Chat Microservice",
                version: "1.0.0",
            },
            servers: [{ url: base || "/" }],
            components: {
                securitySchemes: {
                    bearerAuth: {
                        type: "http",
                        scheme: "bearer",
                        bearerFormat: "JWT",
                    },
                    serviceApiKey: {
                        type: "apiKey",
                        in: "header",
                        name: "x-service-key",
                    },
                },
            },
        },
    });

    await fastify.register(fastifySwaggerUi, { routePrefix: `${base}/docs` });

    // Protection contre le Clickjacking sur le widget /embed/
    const embedPrefix = `${base}/embed`;
    fastify.addHook("onSend", async (request, reply, payload) => {
        const pathname = request.url.split("?")[0] ?? request.url;
        if (pathname === embedPrefix || pathname.startsWith(`${embedPrefix}/`)) {
            reply.header("Content-Security-Policy", `frame-ancestors ${frameAncestors}`);
        }
        return payload;
    });

    await fastify.register(fastifyStatic, {
        root: publicDir,
        prefix: `${base}/embed/`,
    });

    if (base) {
        await fastify.register(healthRoutes, { prefix: base });
        await fastify.register(healthRoutes, { hideFromDocs: true });
    } else {
        await fastify.register(healthRoutes);
    }
    await fastify.register(topicRoutes, { prefix: `${base}/api/v1/topics` });
    await fastify.register(messageRoutes, { prefix: `${base}/api/v1` });

    const io: ChatServer = new Server(fastify.server, {
        path: `${base}/socket.io`,
        cors: {
            origin: corsOrigins,
            credentials: true,
        },
    });

    io.use(socketAuthMiddleware);
    registerChathandlers(io);

    const identityConsumer = await startIdentityEventsConsumer(io, fastify.log);

    topicService.onParticipantRemoved = (topicId, userId) =>
        evictUserFromTopic(io, topicId, userId);
    messageService.onMessageDeleted = (topicId, messageId) =>
        emitMessageDeleted(io, topicId, messageId);

    fastify.addHook("onClose", async () => {
        topicService.onParticipantRemoved = undefined;
        messageService.onMessageDeleted = undefined;
        await identityConsumer?.close()
        await io.close();
    });

    return { fastify, io };
}

const isMainModule =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

attachChatSocketServer(fastify.server, (error) => {
    fastify.log.error(error, "Chat socket event failed")
})

fastify.listen({port: Number(env.port)}, (error, address) => {
    if (error) {
        fastify.log.error(error)
        process.exit(1)
async function start() {
    try {
        const { fastify } = await buildServer();
        const address = await fastify.listen({
            port: Number(env.port),
            host: env.host,
        });
        fastify.log.info(`server listening on ${address}`);
    } catch (error) {
        console.error(error);
        process.exit(1);
    }
}

if (isMainModule) {
    void start();
}
