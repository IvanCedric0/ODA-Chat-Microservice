# Build
FROM node:22-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY ./client/package*.json ./client/
RUN npm --prefix client ci

COPY tsconfig.json ./
COPY prisma ./prisma
COPY prisma7.config.ts ./prisma7.config.ts
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    npx prisma generate --config=prisma7.config.ts

COPY shared/ ./shared/
COPY src ./src
COPY client ./client

ARG VITE_WIDGET_BASE=/api/chat/embed/
ARG VITE_API_BASE_PATH=/api/chat
ARG VITE_SOCKET_PATH=/api/chat/socket.io
ARG VITE_CHAT_PARENT_ORIGINS=http://localhost
ENV VITE_WIDGET_BASE=$VITE_WIDGET_BASE \
    VITE_API_BASE_PATH=$VITE_API_BASE_PATH \
    VITE_SOCKET_PATH=$VITE_SOCKET_PATH \
    VITE_CHAT_PARENT_ORIGINS=$VITE_CHAT_PARENT_ORIGINS

RUN npm run build && npm prune --omit=dev

# Runtime

FROM node:22-alpine 
WORKDIR /app

ENV NODE_ENV=production

# Copy ONLY runtime artifacts from Stage 1
COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/prisma7.config.ts ./

COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh && chown -R node:node /app

USER node

EXPOSE 4007
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "dist/src/server.js"]