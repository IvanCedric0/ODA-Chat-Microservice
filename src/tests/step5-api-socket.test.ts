import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { io as createClient, type Socket } from 'socket.io-client';
import { buildServer } from '../server.js';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import {
  clearRevocationCacheForTesting,
  clearRevocationsForTesting,
  configureAuthForTesting,
  revokeSession,
} from '../services/auth.service.js';
import { mergeHistoryAndBuffer } from '../sockets/socket.handler.js';
import type {
  ClientToServerEvents,
  MessageDTO,
  ServerToClientEvents,
  TopicDTO,
} from '../../shared/contracts.js';

type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_101 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_102 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_999 = '99999999-9999-4999-8999-999999999999';
const VISITOR_USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TENANT_B_USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const TEST_ISSUER = 'http://localhost/api/identity';
const TEST_AUDIENCE = 'odc-campus';

let testRsaKey: { privateKey: CryptoKey; kid: string; publicJwk: JWK };

async function signTestJwt(
  userId: string,
  tenantId = TENANT_A,
  extraClaims: Record<string, unknown> = {},
): Promise<string> {
  return new SignJWT({
    sub: userId,
    tid: tenantId,
    tenant: 'demo',
    roles: ['apprenant'],
    perms: ['tasks:read'],
    membership: 'ACADEMICIAN',
    sid: randomUUID(),
    client_id: 'chat-test-client',
    token_use: 'access',
    ...extraClaims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: testRsaKey.kid, typ: 'at+jwt' })
    .setIssuer(TEST_ISSUER)
    .setAudience(TEST_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(testRsaKey.privateKey);
}

function waitForEvent<T>(
  socket: TypedClientSocket,
  event: keyof ServerToClientEvents,
  timeoutMs = 3000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler as any);
      reject(new Error(`Timeout en attendant l'événement "${String(event)}"`));
    }, timeoutMs);

    const handler = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };

    socket.once(event, handler as any);
  });
}

function connectSocket(
  baseUrl: string,
  token?: string,
  socketPath = '/socket.io',
): Promise<TypedClientSocket> {
  return new Promise((resolve, reject) => {
    const socket: TypedClientSocket = createClient(baseUrl, {
      path: socketPath,
      auth: token !== undefined ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Timeout connexion socket'));
    }, 3000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

describe('Étape 5 : Tests d\'Intégration API REST & Socket.io', () => {
  // ===========================================================================
  // 1. Tests unitaires purs de fusion/buffering (sans DB)
  // ===========================================================================
  describe('Fusion & Déduplication de join_topic (mergeHistoryAndBuffer)', () => {
    it('doit fusionner les nouveaux messages arrivés pendant le chargement d\'historique sans doublon', () => {
      const history: MessageDTO[] = [
        { id: 2, topicId: 1, senderId: USER_101, content: 'msg 2', isDeleted: false, createdAt: '2026-11-26T10:00:02.000Z', replyTo: null },
        { id: 1, topicId: 1, senderId: USER_101, content: 'msg 1', isDeleted: false, createdAt: '2026-11-26T10:00:01.000Z', replyTo: null },
      ];
      const buffered = [
        { type: 'new_message' as const, payload: history[0]! },
        {
          type: 'new_message' as const,
          payload: { id: 3, topicId: 1, senderId: USER_102, content: 'msg 3 live', isDeleted: false, createdAt: '2026-11-26T10:00:03.000Z', replyTo: null },
        },
      ];

      const merged = mergeHistoryAndBuffer(history, buffered);
      assert.strictEqual(merged.length, 3);
      assert.deepStrictEqual(merged.map((m) => m.id), [3, 2, 1]);
    });

    it('ne doit JAMAIS restaurer le texte d\'un message déjà supprimé via REST dans history', () => {
      const history: MessageDTO[] = [
        { id: 10, topicId: 1, senderId: USER_102, content: '', isDeleted: true, createdAt: '2026-11-26T10:00:00.000Z', replyTo: null },
      ];
      const buffered = [
        {
          type: 'new_message' as const,
          payload: { id: 10, topicId: 1, senderId: USER_102, content: 'texte secret supprimé', isDeleted: false, createdAt: '2026-11-26T10:00:00.000Z', replyTo: null },
        },
      ];

      const merged = mergeHistoryAndBuffer(history, buffered);
      assert.strictEqual(merged.length, 1);
      assert.strictEqual(merged[0]?.isDeleted, true);
      assert.strictEqual(merged[0]?.content, '');
    });

    it('doit appliquer message_deleted bufferisé sur un message arrivé pendant le join', () => {
      const history: MessageDTO[] = [];
      const buffered = [
        {
          type: 'new_message' as const,
          payload: { id: 15, topicId: 1, senderId: USER_102, content: 'éphémère', isDeleted: false, createdAt: '2026-11-26T10:00:05.000Z', replyTo: null },
        },
        { type: 'message_deleted' as const, payload: { topicId: 1, messageId: 15 } },
      ];

      const merged = mergeHistoryAndBuffer(history, buffered);
      assert.strictEqual(merged.length, 1);
      assert.strictEqual(merged[0]?.isDeleted, true);
      assert.strictEqual(merged[0]?.content, '');
    });

    it('doit masquer les citations supprimées même si la réponse arrive après message_deleted', () => {
      const history: MessageDTO[] = [
        {
          id: 15,
          topicId: 1,
          senderId: USER_102,
          content: 'Message supprimé',
          isDeleted: false,
          createdAt: '2026-11-26T10:00:05.000Z',
          replyTo: null,
        },
      ];
      const buffered = [
        { type: 'message_deleted' as const, payload: { topicId: 1, messageId: 15 } },
        {
          type: 'new_message' as const,
          payload: {
            id: 16,
            topicId: 1,
            senderId: USER_101,
            content: 'Ma réponse',
            isDeleted: false,
            createdAt: '2026-11-26T10:00:06.000Z',
            replyTo: {
              id: 15,
              senderId: USER_102,
              content: 'Texte privé supprimé',
              isDeleted: false,
            },
          },
        },
      ];

      const merged = mergeHistoryAndBuffer(history, buffered);
      assert.strictEqual(merged.find((message) => message.id === 15)?.content, '');
      assert.deepStrictEqual(merged.find((message) => message.id === 16)?.replyTo, {
        id: 15,
        senderId: USER_102,
        content: '',
        isDeleted: true,
      });
    });
  });

  // ===========================================================================
  // 2. Tests d'Intégration HTTP (fastify.inject) & Socket.io (avec PostgreSQL + JWKS)
  // ===========================================================================
  describe('API REST & Passerelle Temps Réel (PostgreSQL & JWKS)', () => {
    let jwksServer: http.Server;
    let serverContext: Awaited<ReturnType<typeof buildServer>>;
    let prefixedServerContext: Awaited<ReturnType<typeof buildServer>> | null = null;
    let baseUrl: string;
    let createdTopicId: number | null = null;
    let restMessageId: number | null = null;
    const activeSockets: TypedClientSocket[] = [];
    const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
    const embedIndexPath = path.join(publicDir, 'index.html');
    let createdPublicDir = false;
    let createdIndexFixture = false;

    before(async () => {
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch (err: any) {
        throw new Error(
          `Impossible de se connecter à PostgreSQL (${err.message}). ` +
          `Assurez-vous que Docker tourne bien avec "docker compose up -d".`
        );
      }

      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const jwk = await exportJWK(publicKey);
      const kid = await calculateJwkThumbprint(jwk);
      testRsaKey = {
        privateKey,
        kid,
        publicJwk: { ...jwk, kid, alg: 'RS256', use: 'sig' },
      };

      jwksServer = http.createServer((req, res) => {
        if (req.url === '/.well-known/jwks.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ keys: [testRsaKey.publicJwk] }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', resolve));
      const addr = jwksServer.address();
      if (!addr || typeof addr === 'string') throw new Error('Invalid JWKS test server address');

      configureAuthForTesting({
        nodeEnv: 'production',
        jwtJwksUrl: `http://127.0.0.1:${addr.port}/.well-known/jwks.json`,
        jwtIssuer: TEST_ISSUER,
        jwtAudience: TEST_AUDIENCE,
      });

      // Sur un clone tout neuf, /public/ est ignoré par Git et le client n'est pas encore buildé
      if (!fs.existsSync(publicDir)) {
        fs.mkdirSync(publicDir, { recursive: true });
        createdPublicDir = true;
      }
      if (!fs.existsSync(embedIndexPath)) {
        fs.writeFileSync(embedIndexPath, '<!doctype html><html><body>Chat Widget Fixture</body></html>');
        createdIndexFixture = true;
      }

      serverContext = await buildServer({ logger: false, basePath: '' });
      baseUrl = await serverContext.fastify.listen({ port: 0, host: '127.0.0.1' });
    });

    after(async () => {
      for (const s of activeSockets) {
        if (s.connected) s.disconnect();
      }
      if (createdTopicId) {
        try {
          await prisma.topic.delete({ where: { id: createdTopicId } });
        } catch {
          // Ignorer si déjà supprimé
        }
      }
      if (prefixedServerContext) {
        await prefixedServerContext.fastify.close();
      }
      if (serverContext) {
        await serverContext.fastify.close();
      }
      if (jwksServer) {
        await new Promise<void>((resolve, reject) => jwksServer.close((err) => (err ? reject(err) : resolve())));
      }
      configureAuthForTesting();
      await clearRevocationsForTesting();
      if (createdIndexFixture && fs.existsSync(embedIndexPath)) {
        fs.unlinkSync(embedIndexPath);
      }
      if (createdPublicDir && fs.existsSync(publicDir)) {
        fs.rmSync(publicDir, { recursive: true, force: true });
      }
      await prisma.$disconnect();
    });

    it('GET /health doit retourner 200 et GET /embed/ doit inclure la CSP frame-ancestors', async () => {
      const healthRes = await serverContext.fastify.inject({ method: 'GET', url: '/health' });
      assert.strictEqual(healthRes.statusCode, 200);
      assert.strictEqual(healthRes.json().status, 'ok');

      const embedRes = await serverContext.fastify.inject({ method: 'GET', url: '/embed/?topicId=1' });
      assert.strictEqual(embedRes.statusCode, 200);
      assert.match(String(embedRes.headers['content-security-policy']), /frame-ancestors 'self'/);
    });

    it('POST /api/v1/topics doit rejeter sans x-service-key (401) puis créer avec tenantId (201)', async () => {
      const unauth = await serverContext.fastify.inject({
        method: 'POST',
        url: '/api/v1/topics',
        payload: {
          tenantId: TENANT_A,
          serviceName: 'forum',
          title: 'Test Step 5',
          participants: [{ userId: USER_101, displayName: 'Alice' }, { userId: USER_102 }],
        },
      });
      assert.strictEqual(unauth.statusCode, 401);

      const createdRes = await serverContext.fastify.inject({
        method: 'POST',
        url: '/api/v1/topics',
        headers: { 'x-service-key': env.serviceKey },
        payload: {
          tenantId: TENANT_A,
          serviceName: 'forum',
          title: 'Test Step 5',
          participants: [{ userId: USER_101, displayName: 'Alice' }, { userId: USER_102 }],
        },
      });
      assert.strictEqual(createdRes.statusCode, 201);

      const topic = createdRes.json() as TopicDTO;
      assert.ok(topic.id > 0);
      assert.strictEqual(topic.tenantId, TENANT_A);
      assert.deepStrictEqual(
        (topic.participants ?? []).map((p) => p.userId).sort(),
        [USER_101, USER_102].sort(),
      );
      createdTopicId = topic.id;
    });

    it('GET /api/v1/topics/:topicId/messages doit valider auth JWKS, VISITOR (403), cross-tenant (404) et autorisations', async () => {
      assert.ok(createdTopicId);

      // 400 sur limit > 100
      const badLimit = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages?limit=1000000`,
      });
      assert.strictEqual(badLimit.statusCode, 400);

      // 400 sur topicId = 0
      const badTopic = await serverContext.fastify.inject({
        method: 'GET',
        url: '/api/v1/topics/0/messages',
      });
      assert.strictEqual(badTopic.statusCode, 400);

      // 401 sans JWT
      const noJwt = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
      });
      assert.strictEqual(noJwt.statusCode, 401);

      // 401 pour token machine client_credentials
      const clientTokenRes = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: {
          authorization: `Bearer ${await signTestJwt('tasks-svc', TENANT_A, { client_id: 'tasks-svc' })}`,
        },
      });
      assert.strictEqual(clientTokenRes.statusCode, 401);

      // 403 pour compte VISITOR
      const visitorRes = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: {
          authorization: `Bearer ${await signTestJwt(VISITOR_USER, TENANT_A, { membership: 'VISITOR' })}`,
        },
      });
      assert.strictEqual(visitorRes.statusCode, 403);

      // 404 cross-tenant (utilisateur de TENANT_B)
      const crossTenant = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: { authorization: `Bearer ${await signTestJwt(TENANT_B_USER, TENANT_B)}` },
      });
      assert.strictEqual(crossTenant.statusCode, 404);

      // 403 pour utilisateur non-membre dans TENANT_A
      const forbidden = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: { authorization: `Bearer ${await signTestJwt(USER_999, TENANT_A)}` },
      });
      assert.strictEqual(forbidden.statusCode, 403);

      // 200 pour membre légitime (USER_101)
      const ok = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: { authorization: `Bearer ${await signTestJwt(USER_101, TENANT_A)}` },
      });
      assert.strictEqual(ok.statusCode, 200);
      assert.ok(Array.isArray(ok.json()));
    });

    it('Socket.io doit rejeter les connexions sans JWT, avec JWT invalide ou compte VISITOR', async () => {
      await assert.rejects(() => connectSocket(baseUrl), /Missing token/i);
      await assert.rejects(() => connectSocket(baseUrl, 'invalid.jwt.token'), /Invalid token/i);

      const visitorToken = await signTestJwt(VISITOR_USER, TENANT_A, { membership: 'VISITOR' });
      await assert.rejects(() => connectSocket(baseUrl, visitorToken), /Forbidden: VISITOR/i);

      const sid = randomUUID();
      const revokedToken = await signTestJwt(USER_101, TENANT_A, { sid });
      await revokeSession(sid);
      await assert.rejects(() => connectSocket(baseUrl, revokedToken), /Invalid token/i);

      const revokedRest = await serverContext.fastify.inject({
        method: 'GET',
        url: `/api/v1/topics/${createdTopicId}/messages`,
        headers: { authorization: `Bearer ${revokedToken}` },
      });
      assert.strictEqual(revokedRest.statusCode, 401);
    });

    it('Socket.io doit refuser join_topic pour un non-membre ou cross-tenant et gérer les payloads invalides sans crash', async () => {
      assert.ok(createdTopicId);
      const outsider = await connectSocket(baseUrl, await signTestJwt(USER_999, TENANT_A));
      const crossTenantUser = await connectSocket(baseUrl, await signTestJwt(USER_101, TENANT_B));
      activeSockets.push(outsider, crossTenantUser);

      const errPromise = waitForEvent<{ code: string; message: string }>(outsider, 'error_event');
      outsider.emit('join_topic', { topicId: createdTopicId });
      assert.strictEqual((await errPromise).code, 'FORBIDDEN_NOT_PARTICIPANT');

      const tenantErrPromise = waitForEvent<{ code: string; message: string }>(crossTenantUser, 'error_event');
      crossTenantUser.emit('join_topic', { topicId: createdTopicId });
      assert.strictEqual((await tenantErrPromise).code, 'TOPIC_NOT_FOUND');

      const badPayloadPromise = waitForEvent<{ code: string; message: string }>(outsider, 'error_event');
      outsider.emit('send_message', null as any);
      assert.strictEqual((await badPayloadPromise).code, 'INVALID_PAYLOAD');

      outsider.disconnect();
      crossTenantUser.disconnect();
    });

    it('Socket.io doit diffuser new_message, synchroniser DELETE REST -> message_deleted, et expulser un participant retiré', async () => {
      assert.ok(createdTopicId);

      const socket101 = await connectSocket(baseUrl, await signTestJwt(USER_101, TENANT_A));
      const socket102 = await connectSocket(baseUrl, await signTestJwt(USER_102, TENANT_A));
      activeSockets.push(socket101, socket102);

      // 1. Les deux membres rejoignent le salon
      const joined101 = waitForEvent<{ topicId: number; history: MessageDTO[] }>(socket101, 'room_joined');
      const joined102 = waitForEvent<{ topicId: number; history: MessageDTO[] }>(socket102, 'room_joined');
      socket101.emit('join_topic', { topicId: createdTopicId });
      socket102.emit('join_topic', { topicId: createdTopicId });
      assert.strictEqual((await joined101).topicId, createdTopicId);
      assert.strictEqual((await joined102).topicId, createdTopicId);

      // 2. USER_101 envoie un message -> reçu par USER_101 ET USER_102
      const msgFor101 = waitForEvent<MessageDTO>(socket101, 'new_message');
      const msgFor102 = waitForEvent<MessageDTO>(socket102, 'new_message');
      socket101.emit('send_message', { topicId: createdTopicId, content: 'Hello Step 5!' });

      const [received101, received102] = await Promise.all([msgFor101, msgFor102]);
      assert.strictEqual(received101.content, 'Hello Step 5!');
      assert.strictEqual(received102.id, received101.id);
      assert.strictEqual(received101.senderId, USER_101);
      restMessageId = received101.id;

      // 3. USER_102 ne peut pas supprimer le message de USER_101 (REST -> 403)
      const forbiddenDel = await serverContext.fastify.inject({
        method: 'DELETE',
        url: `/api/v1/messages/${restMessageId}`,
        headers: { authorization: `Bearer ${await signTestJwt(USER_102, TENANT_A)}` },
      });
      assert.strictEqual(forbiddenDel.statusCode, 403);

      // 4. USER_101 supprime via REST -> 200 ET socket102 reçoit message_deleted en temps réel
      const deletedEvent102 = waitForEvent<{ topicId: number; messageId: number }>(socket102, 'message_deleted');
      const okDel = await serverContext.fastify.inject({
        method: 'DELETE',
        url: `/api/v1/messages/${restMessageId}`,
        headers: { authorization: `Bearer ${await signTestJwt(USER_101, TENANT_A)}` },
      });
      assert.strictEqual(okDel.statusCode, 200);
      assert.strictEqual(okDel.json().isDeleted, true);
      assert.strictEqual(okDel.json().content, '');

      const wsDeleted = await deletedEvent102;
      assert.strictEqual(wsDeleted.topicId, createdTopicId);
      assert.strictEqual(wsDeleted.messageId, restMessageId);

      // 5. Retrait du participant USER_102 -> son socket est expulsé et ne reçoit plus les messages suivants
      const evictedPromise = waitForEvent<{ code: string; message: string }>(socket102, 'error_event');
      const removeRes = await serverContext.fastify.inject({
        method: 'DELETE',
        url: `/api/v1/topics/${createdTopicId}/participants/${USER_102}`,
        headers: { 'x-service-key': env.serviceKey },
      });
      assert.strictEqual(removeRes.statusCode, 200);
      assert.strictEqual((await evictedPromise).code, 'REMOVED_FROM_TOPIC');

      let receivedAfterEviction = false;
      socket102.once('new_message', () => {
        receivedAfterEviction = true;
      });

      const msgAfterEviction = waitForEvent<MessageDTO>(socket101, 'new_message');
      socket101.emit('send_message', { topicId: createdTopicId, content: 'Secret après retrait' });
      assert.strictEqual((await msgAfterEviction).content, 'Secret après retrait');

      await new Promise((r) => setTimeout(r, 150));
      assert.strictEqual(receivedAfterEviction, false, 'Le membre expulsé ne doit plus recevoir de messages');
    });

    it('BASE_PATH=/api/chat doit préfixer REST, /embed/, /health et Socket.io derrière Traefik', async () => {
      assert.ok(createdTopicId);

      prefixedServerContext = await buildServer({ logger: false, basePath: '/api/chat' });
      const prefixedUrl = await prefixedServerContext.fastify.listen({ port: 0, host: '127.0.0.1' });

      const healthRes = await prefixedServerContext.fastify.inject({ method: 'GET', url: '/api/chat/health' });
      assert.strictEqual(healthRes.statusCode, 200);

      const rootHealthRes = await prefixedServerContext.fastify.inject({ method: 'GET', url: '/health' });
      assert.strictEqual(rootHealthRes.statusCode, 200);

      const embedRes = await prefixedServerContext.fastify.inject({ method: 'GET', url: '/api/chat/embed/?topicId=1' });
      assert.strictEqual(embedRes.statusCode, 200);
      assert.match(String(embedRes.headers['content-security-policy']), /frame-ancestors 'self'/);

      const msgsRes = await prefixedServerContext.fastify.inject({
        method: 'GET',
        url: `/api/chat/api/v1/topics/${createdTopicId}/messages`,
        headers: { authorization: `Bearer ${await signTestJwt(USER_101, TENANT_A)}` },
      });
      assert.strictEqual(msgsRes.statusCode, 200);

      const prefixedSocket = await connectSocket(
        prefixedUrl,
        await signTestJwt(USER_101, TENANT_A),
        '/api/chat/socket.io',
      );
      activeSockets.push(prefixedSocket);
      const joined = waitForEvent<{ topicId: number; history: MessageDTO[] }>(prefixedSocket, 'room_joined');
      prefixedSocket.emit('join_topic', { topicId: createdTopicId });
      assert.strictEqual((await joined).topicId, createdTopicId);
      prefixedSocket.disconnect();
    });

    it('buildServer doit restaurer les révocations actives depuis PostgreSQL après redémarrage', async () => {
      assert.ok(createdTopicId);

      const sid = randomUUID();
      const revokedToken = await signTestJwt(USER_101, TENANT_A, { sid });
      await revokeSession(sid);

      // Vide la mémoire puis démarre une nouvelle instance serveur pour simuler un redémarrage
      clearRevocationCacheForTesting();
      const restarted = await buildServer({ logger: false, basePath: '' });
      try {
        const restartedUrl = await restarted.fastify.listen({ port: 0, host: '127.0.0.1' });
        await assert.rejects(() => connectSocket(restartedUrl, revokedToken), /Invalid token/i);
        const restartedRest = await restarted.fastify.inject({
          method: 'GET',
          url: `/api/v1/topics/${createdTopicId}/messages`,
          headers: { authorization: `Bearer ${revokedToken}` },
        });
        assert.strictEqual(restartedRest.statusCode, 401);
      } finally {
        await restarted.fastify.close();
      }
    });
  });
});
