import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { describe, it, beforeEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import amqp from 'amqplib';
import jwt from 'jsonwebtoken';
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import {
  clearRevocationsForTesting,
  configureRevocationStoreForTesting,
  createJwtVerifier,
  getRevocationCacheStatsForTesting,
  loadRevocations,
  pruneExpiredRevocationCache,
  revokeSession,
  verifyJwtToken,
  type RevocationKind,
  type RevocationRecord,
} from '../services/auth.service.js';
import { startIdentityEventsConsumer } from '../events/identity-events.consumer.js';
import type { ChatServer } from '../sockets/socket.handler.js';
import { MessageService } from '../services/message.service.js';
import { TopicService } from '../services/topic.service.js';
import type { MessageRepository } from '../repositories/message.repo.js';
import type { TopicRepository } from '../repositories/topic.repo.js';
import { Prisma, type Message, type Topic, type TopicParticipant } from '../generated/prisma/client.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_10 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_20 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_99 = '99999999-9999-4999-8999-999999999999';

describe('Étape 4 : Tests Unitaires Couche Services (MessageService & AuthService JWKS)', () => {
  describe('MessageService (Fake Repositories & Spies)', () => {
    let calls: {
      findMessagesByTopic: number;
      createMessage: number;
      softDeleteMessage: number;
      findMessageById: number;
      isParticipant: number;
      findTopicById: number;
    };

    let fakeTopics: Map<number, { exists: boolean; tenantId: string; participants: Set<string> }>;
    let fakeMessages: Map<number, Message>;
    let fakeTopicRepo: Partial<TopicRepository>;
    let fakeMessageRepo: Partial<MessageRepository>;
    let service: MessageService;

    beforeEach(() => {
      calls = {
        findMessagesByTopic: 0,
        createMessage: 0,
        softDeleteMessage: 0,
        findMessageById: 0,
        isParticipant: 0,
        findTopicById: 0,
      };

      fakeTopics = new Map();
      fakeMessages = new Map();

      // Salon 1 rattaché à TENANT_A avec USER_10 et USER_20
      fakeTopics.set(1, {
        exists: true,
        tenantId: TENANT_A,
        participants: new Set([USER_10, USER_20]),
      });

      fakeTopicRepo = {
        findTopicById: async (id: number, tenantId?: string) => {
          calls.findTopicById++;
          const topic = fakeTopics.get(id);
          if (!topic || !topic.exists) return null;
          if (tenantId && topic.tenantId !== tenantId) return null;
          return {
            id,
            tenantId: topic.tenantId,
            serviceName: 'forum',
            title: 'Topic Test',
            createdAt: new Date(),
            externalRef: null,
          };
        },
        isParticipant: async (topicId: number, userId: string) => {
          calls.isParticipant++;
          const topic = fakeTopics.get(topicId);
          if (!topic || !topic.participants.has(userId)) return null;
          return { topicId, userId, joinedAt: new Date(), displayName: null };
        },
      };

      fakeMessageRepo = {
        findMessagesByTopic: async (query) => {
          calls.findMessagesByTopic++;
          return Array.from(fakeMessages.values())
            .filter((message) => message.topicId === query.topicId)
            .map((message) => ({ ...message, replyToMessage: null }));
        },
        createMessage: async (input) => {
          calls.createMessage++;
          const newMsg: Message = {
            id: BigInt(fakeMessages.size + 1),
            topicId: input.topicId,
            senderId: input.senderId,
            senderName: null,
            content: input.content,
            isDeleted: false,
            createdAt: new Date(),
            replyToMessageId: input.replyToMessageId === undefined
              ? null
              : BigInt(input.replyToMessageId),
          };
          fakeMessages.set(Number(newMsg.id), newMsg);
          const replyTarget = input.replyToMessageId === undefined
            ? null
            : fakeMessages.get(input.replyToMessageId);
          return {
            ...newMsg,
            replyToMessage: replyTarget
              ? {
                  id: replyTarget.id,
                  senderId: replyTarget.senderId,
                  content: replyTarget.content,
                  isDeleted: replyTarget.isDeleted,
                }
              : null,
          };
        },
        findMessageById: async (id: bigint | number) => {
          calls.findMessageById++;
          const message = fakeMessages.get(Number(id));
          return message ? { ...message, replyToMessage: null } : null;
        },
        softDeleteMessage: async (id: bigint | number) => {
          calls.softDeleteMessage++;
          const msg = fakeMessages.get(Number(id));
          if (!msg) throw new Error('Not found');
          msg.isDeleted = true;
          return { ...msg, replyToMessage: null };
        },
      };

      service = new MessageService(
        fakeMessageRepo as MessageRepository,
        fakeTopicRepo as TopicRepository
      );
    });
    describe('Lecture d\'historique (getTopicMessages)', () => {
      it('REFUS : l\'utilisateur non-participant ne doit pas pouvoir lire l\'historique et la méthode de lecture ne doit JAMAIS être appelée', async () => {
        await assert.rejects(
          () => service.getTopicMessages(1, USER_99, 50, undefined, TENANT_A),
          /FORBIDDEN_NOT_PARTICIPANT/
        );

        assert.strictEqual(calls.findMessagesByTopic, 0);
      });

      it('REFUS : un utilisateur d\'un autre tenant ne doit pas accéder au salon (TOPIC_NOT_FOUND)', async () => {
        await assert.rejects(
          () => service.getTopicMessages(1, USER_10, 50, undefined, TENANT_B),
          /TOPIC_NOT_FOUND/
        );

        assert.strictEqual(calls.findMessagesByTopic, 0);
      });

      it('REFUS : salon inexistant doit rejeter sans appeler la méthode de lecture', async () => {
        await assert.rejects(
          () => service.getTopicMessages(999, USER_10, 50, undefined, TENANT_A),
          /TOPIC_NOT_FOUND/
        );

        assert.strictEqual(calls.findMessagesByTopic, 0);
      });

      it('AUTORISÉ : un membre légitime peut lire l\'historique', async () => {
        fakeMessages.set(1, {
          id: 1n,
          topicId: 1,
          senderId: USER_20,
          content: 'Bienvenue dans le salon',
          isDeleted: false,
          createdAt: new Date(),
          replyToMessageId: null,
          senderName: null,
        });

        const messages = await service.getTopicMessages(1, USER_10, 50, undefined, TENANT_A);

        assert.strictEqual(calls.findMessagesByTopic, 1);
        assert.strictEqual(messages.length, 1);
        assert.strictEqual(messages[0]?.content, 'Bienvenue dans le salon');
        assert.strictEqual(messages[0]?.senderId, USER_20);
        assert.strictEqual(typeof messages[0]?.id, 'number');
      });

      it('normalise userId en minuscules lors de l’auto-hydratation displayName dans getTopicMessages', async () => {
        const updatedArgs: Array<{ userId: string; displayName: string }> = [];
        const customTopicRepo: Partial<TopicRepository> = {
          ...fakeTopicRepo,
          updateParticipantDisplayName: async (userId: string, displayName: string) => {
            updatedArgs.push({ userId, displayName });
            return { count: 1 };
          },
        };
        const localService = new MessageService(
          fakeMessageRepo as MessageRepository,
          customTopicRepo as TopicRepository,
        );

        await localService.getTopicMessages(1, USER_10.toUpperCase(), 20, undefined, TENANT_A, '  Alice Upper  ');
        assert.deepStrictEqual(updatedArgs, [{ userId: USER_10, displayName: 'Alice Upper' }]);
      });
    });

    describe('Envoi de message (postMessage)', () => {
      it('REFUS : l\'utilisateur non-participant ne peut pas envoyer et createMessage ne doit JAMAIS être appelé', async () => {
        await assert.rejects(
          () => service.postMessage(1, USER_99, 'Tentative non autorisée', TENANT_A),
          /FORBIDDEN_NOT_PARTICIPANT/
        );

        assert.strictEqual(calls.createMessage, 0);
      });

      it('REFUS : envoi cross-tenant rejeté sans appeler createMessage', async () => {
        await assert.rejects(
          () => service.postMessage(1, USER_10, 'Cross tenant', TENANT_B),
          /TOPIC_NOT_FOUND/
        );

        assert.strictEqual(calls.createMessage, 0);
      });

      it('REFUS : envoi dans un salon inexistant ne doit JAMAIS appeler createMessage', async () => {
        await assert.rejects(
          () => service.postMessage(999, USER_10, 'Message salon fantôme', TENANT_A),
          /TOPIC_NOT_FOUND/
        );

        assert.strictEqual(calls.createMessage, 0);
      });

      it('REFUS : message vide ne doit pas passer la vérification et ne doit JAMAIS appeler createMessage', async () => {
        await assert.rejects(
          () => service.postMessage(1, USER_10, '    ', TENANT_A),
          /EMPTY_MESSAGE/
        );

        assert.strictEqual(calls.createMessage, 0);
      });

      it('AUTORISÉ : un membre peut envoyer un message valide', async () => {
        const dto = await service.postMessage(1, USER_10.toUpperCase(), '  Bonjour le monde !  ', TENANT_A);

        assert.strictEqual(calls.createMessage, 1);
        assert.strictEqual(dto.content, 'Bonjour le monde !');
        assert.strictEqual(dto.senderId, USER_10);
        assert.strictEqual(dto.isDeleted, false);
      });

      it('persists a reply reference and rejects a message from another topic', async () => {
        fakeMessages.set(1, {
          id: 1n,
          topicId: 1,
          senderId: USER_20,
          content: 'Message cité',
          isDeleted: false,
          createdAt: new Date(),
          replyToMessageId: null,
          senderName: null,
        });

        const reply = await service.postMessage(1, USER_10, 'Ma réponse', TENANT_A, undefined, 1);
        assert.strictEqual(fakeMessages.get(reply.id)?.replyToMessageId, 1n);
        assert.deepStrictEqual(reply.replyTo, {
          id: 1,
          senderId: USER_20,
          content: 'Message cité',
          isDeleted: false,
        });

        fakeMessages.set(50, {
          id: 50n,
          topicId: 2,
          senderId: USER_20,
          content: 'Autre salon',
          isDeleted: false,
          createdAt: new Date(),
          replyToMessageId: null,
          senderName: null,
        });
        const createCalls = calls.createMessage;

        await assert.rejects(
          () => service.postMessage(1, USER_10, 'Référence interdite', TENANT_A, undefined, 50),
          /MESSAGE_NOT_FOUND/,
        );
        assert.strictEqual(calls.createMessage, createCalls);
      });
    });

    describe('Suppression de message (deleteMessage)', () => {
      beforeEach(() => {
        fakeMessages.set(42, {
          id: 42n,
          topicId: 1,
          senderId: USER_10,
          content: 'Mon message original',
          isDeleted: false,
          createdAt: new Date(),
          replyToMessageId: null,
          senderName: null,
        });
      });

      it('REFUS : tentative de suppression par un autre utilisateur ne doit JAMAIS modifier le message', async () => {
        await assert.rejects(
          () => service.deleteMessage(42, USER_20, TENANT_A),
          /FORBIDDEN_NOT_AUTHOR/
        );

        assert.strictEqual(calls.softDeleteMessage, 0);
        assert.strictEqual(fakeMessages.get(42)?.isDeleted, false);
      });

      it('REFUS : tentative de suppression cross-tenant ne doit JAMAIS modifier le message', async () => {
        await assert.rejects(
          () => service.deleteMessage(42, USER_10, TENANT_B),
          /MESSAGE_NOT_FOUND/
        );

        assert.strictEqual(calls.softDeleteMessage, 0);
      });

      it('REFUS : suppression d\'un message inexistant ne doit JAMAIS appeler softDeleteMessage', async () => {
        await assert.rejects(
          () => service.deleteMessage(9999, USER_10, TENANT_A),
          /MESSAGE_NOT_FOUND/
        );

        assert.strictEqual(calls.softDeleteMessage, 0);
      });

      it('AUTORISÉ : l\'auteur légitime peut supprimer son propre message', async () => {
        const result = await service.deleteMessage(42, USER_10, TENANT_A);

        assert.strictEqual(calls.softDeleteMessage, 1);
        assert.strictEqual(result.isDeleted, true);
        assert.strictEqual(fakeMessages.get(42)?.isDeleted, true);
      });
    });
  });

  describe('AuthService RS256 + JWKS & Option A', () => {
    const ISSUER = 'http://localhost/api/identity';
    const AUDIENCE = 'odc-campus';

    let server: http.Server;
    let jwksUrl: string;
    let currentJwks: { keys: JWK[] };
    let primaryKey: { privateKey: CryptoKey; kid: string };
    let rotatedKey: { privateKey: CryptoKey; kid: string; publicJwk: JWK };

    async function makeRsaKey() {
      const { publicKey, privateKey } = await generateKeyPair('RS256');
      const jwk = await exportJWK(publicKey);
      const kid = await calculateJwkThumbprint(jwk);
      return {
        privateKey,
        kid,
        publicJwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } as JWK,
      };
    }

    async function signIdentityJwt(
      key: { privateKey: CryptoKey; kid: string },
      claims: Record<string, unknown>,
      opts?: { issuer?: string; audience?: string; typ?: string }
    ) {
      return new SignJWT({
        sub: USER_10,
        tid: TENANT_A,
        tenant: 'demo',
        roles: ['apprenant'],
        perms: ['tasks:read'],
        membership: 'ACADEMICIAN',
        sid: randomUUID(),
        client_id: 'demo-service',
        token_use: 'access',
        ...claims,
      })
        .setProtectedHeader({ alg: 'RS256', kid: key.kid, typ: opts?.typ ?? 'at+jwt' })
        .setIssuer(opts?.issuer ?? ISSUER)
        .setAudience(opts?.audience ?? AUDIENCE)
        .setIssuedAt()
        .setExpirationTime('15m')
        .sign(key.privateKey);
    }

    before(async () => {
      const k1 = await makeRsaKey();
      const k2 = await makeRsaKey();
      primaryKey = { privateKey: k1.privateKey, kid: k1.kid };
      rotatedKey = k2;
      currentJwks = { keys: [k1.publicJwk] };

      server = http.createServer((req, res) => {
        if (req.url === '/.well-known/jwks.json') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(currentJwks));
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Invalid test server address');
      jwksUrl = `http://127.0.0.1:${addr.port}/.well-known/jwks.json`;
    });

    after(async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    it('valide un token RS256 via JWKS et normalise les UUID en minuscules', async () => {
      const verify = createJwtVerifier({
        nodeEnv: 'production',
        jwtJwksUrl: jwksUrl,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });

      const sid = randomUUID().toUpperCase();
      const token = await signIdentityJwt(primaryKey, {
        sub: USER_10.toUpperCase(),
        tid: TENANT_A.toUpperCase(),
        sid,
      });

      const user = await verify(token);
      assert.ok(user);
      assert.strictEqual(user.userId, USER_10);
      assert.strictEqual(user.tenantId, TENANT_A);
      assert.strictEqual(user.sessionId, sid.toLowerCase());
      assert.strictEqual(user.membership, 'ACADEMICIAN');
    });

    it('extrait displayName depuis name, avec repli sur email et ignore les valeurs vides', async () => {
      const verify = createJwtVerifier({
        nodeEnv: 'production',
        jwtJwksUrl: jwksUrl,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });

      const withName = await verify(await signIdentityJwt(primaryKey, { name: '  Alice Diallo  ', email: 'alice@odc.dev' }));
      assert.strictEqual(withName?.displayName, 'Alice Diallo');

      const withBlankName = await verify(await signIdentityJwt(primaryKey, { name: '   ', email: '  bob@odc.dev  ' }));
      assert.strictEqual(withBlankName?.displayName, 'bob@odc.dev');

      const withoutBoth = await verify(await signIdentityJwt(primaryKey, { name: '  ', email: '  ' }));
      assert.strictEqual(withoutBoth?.displayName, undefined);
    });

    it('rejette un mauvais issuer, une mauvaise audience, un client_credentials ou des claims non-UUID', async () => {
      const verify = createJwtVerifier({
        nodeEnv: 'production',
        jwtJwksUrl: jwksUrl,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });

      const badIss = await signIdentityJwt(primaryKey, {}, { issuer: 'http://evil.local' });
      const badAud = await signIdentityJwt(primaryKey, {}, { audience: 'other-app' });
      const clientCreds = await signIdentityJwt(primaryKey, { sub: 'tasks-svc', client_id: 'tasks-svc' });
      const badSub = await signIdentityJwt(primaryKey, { sub: '12345' });
      const missingTid = await signIdentityJwt(primaryKey, { tid: undefined });

      assert.strictEqual(await verify(badIss), null);
      assert.strictEqual(await verify(badAud), null);
      assert.strictEqual(await verify(clientCreds), null);
      assert.strictEqual(await verify(badSub), null);
      assert.strictEqual(await verify(missingTid), null);
    });

    it('lève FORBIDDEN_VISITOR pour un compte VISITOR (sauf pfa=true)', async () => {
      const verify = createJwtVerifier({
        nodeEnv: 'production',
        jwtJwksUrl: jwksUrl,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });

      const visitorToken = await signIdentityJwt(primaryKey, { membership: 'VISITOR', pfa: false });
      await assert.rejects(() => verify(visitorToken), /FORBIDDEN_VISITOR/);

      const pfaToken = await signIdentityJwt(primaryKey, { membership: 'VISITOR', pfa: true });
      const admin = await verify(pfaToken);
      assert.strictEqual(admin?.isPlatformAdmin, true);
    });

    it('recharge le JWKS automatiquement lors d\'une rotation de kid', async () => {
      const verify = createJwtVerifier({
        nodeEnv: 'production',
        jwtJwksUrl: jwksUrl,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
        jwksCooldownMs: 0,
      });

      // 1. Premier appel avec la clé initiale pour mettre en cache le JWKS
      const firstToken = await signIdentityJwt(primaryKey, {});
      assert.ok(await verify(firstToken));

      // 2. Rotation côté identity : nouvelle clé exposée sur /.well-known/jwks.json
      currentJwks = {
        keys: [rotatedKey.publicJwk],
      };

      const rotatedToken = await signIdentityJwt(rotatedKey, {});
      const user = await verify(rotatedToken);
      assert.ok(user);
      assert.strictEqual(user.userId, USER_10);
    });

    it('Option A : autorise le fallback HS256 hors production uniquement', async () => {
      const hsSecret = 'unit-test-hs256-secret';
      const devVerify = createJwtVerifier({
        nodeEnv: 'development',
        jwtSecret: hsSecret,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });
      const prodVerify = createJwtVerifier({
        nodeEnv: 'production',
        jwtSecret: hsSecret,
        jwtIssuer: ISSUER,
        jwtAudience: AUDIENCE,
      });

      const hsToken = jwt.sign(
        {
          sub: USER_10,
          tid: TENANT_A,
          membership: 'ACADEMICIAN',
          token_use: 'access',
          client_id: 'dev',
        },
        hsSecret,
        { expiresIn: '1h' }
      );

      assert.strictEqual((await devVerify(hsToken))?.userId, USER_10);
      assert.strictEqual(await prodVerify(hsToken), null);
    });

  });

  describe('TopicService (v2 idempotence externalRef, participants & getUserTopics)', () => {
    it('gère l’idempotence externalRef, la casse, la race P2002 et rejette les displayName invalides', async () => {
      const storedTopics = new Map<number, Topic & { participants: TopicParticipant[] }>();
      let nextId = 1;
      let throwP2002Once = false;
      let p2002Winner: (Topic & { participants: TopicParticipant[] }) | null = null;

      const fakeRepo: Partial<TopicRepository> = {
        createTopicWithParticipants: async (body) => {
          if (throwP2002Once) {
            throwP2002Once = false;
            if (p2002Winner) storedTopics.set(p2002Winner.id, p2002Winner);
            throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
              code: 'P2002',
              clientVersion: '7.10.1',
            });
          }
          const id = nextId++;
          const topic: Topic & { participants: TopicParticipant[] } = {
            id,
            tenantId: body.tenantId,
            serviceName: body.serviceName,
            title: body.title,
            externalRef: body.externalRef ?? null,
            createdAt: new Date(),
            participants: body.participants.map((p) => ({
              topicId: id,
              userId: p.userId,
              displayName: p.displayName ?? null,
              joinedAt: new Date(),
            })),
          };
          storedTopics.set(id, topic);
          return topic;
        },
        findByExternalRef: async (tenantId, serviceName, externalRef) => {
          for (const t of storedTopics.values()) {
            if (t.tenantId === tenantId && t.serviceName === serviceName && t.externalRef === externalRef) {
              return t;
            }
          }
          return null;
        },
        addParticipants: async (topicId, participants) => {
          const topic = storedTopics.get(topicId);
          if (!topic) return { count: 0 };
          let count = 0;
          for (const p of participants) {
            if (!topic.participants.some((existing) => existing.userId === p.userId)) {
              topic.participants.push({
                topicId,
                userId: p.userId,
                displayName: p.displayName ?? null,
                joinedAt: new Date(),
              });
              count++;
            }
          }
          return { count };
        },
        findTopicByIdWithParticipants: async (id, tenantId) => {
          const t = storedTopics.get(id);
          if (!t || (tenantId && t.tenantId !== tenantId)) return null;
          return t;
        },
      };

      const topicSvc = new TopicService(fakeRepo as TopicRepository);

      // displayName vide ou espaces -> rejeté
      await assert.rejects(
        () =>
          topicSvc.createTopic({
            tenantId: TENANT_A,
            serviceName: 'tasks',
            title: 'Bad Name',
            participants: [{ userId: USER_10, displayName: '   ' }],
          }),
        /INVALID_DISPLAY_NAME/,
      );

      // externalRef espaces seuls -> traité comme absent (null)
      const adhoc = await topicSvc.createTopic({
        tenantId: TENANT_A,
        serviceName: 'tasks',
        title: 'Whitespace Ref',
        externalRef: '   ',
        participants: [{ userId: USER_10 }],
      });
      assert.strictEqual(adhoc.created, true);
      assert.strictEqual(adhoc.topic.externalRef, null);

      // 1ère création avec externalRef -> created: true
      const first = await topicSvc.createTopic({
        tenantId: TENANT_A,
        serviceName: '  Tasks  ',
        title: 'Task 42',
        externalRef: '  Task-42  ',
        participants: [{ userId: USER_10.toUpperCase(), displayName: '  Alice  ' }],
      });
      assert.strictEqual(first.created, true);
      assert.strictEqual(first.topic.serviceName, 'tasks');
      assert.strictEqual(first.topic.externalRef, 'Task-42');

      // 2ème appel avec même externalRef + nouveau participant -> created: false + merge additif
      const retry = await topicSvc.createTopic({
        tenantId: TENANT_A,
        serviceName: 'tasks',
        title: 'Task 42',
        externalRef: 'Task-42',
        participants: [{ userId: USER_10 }, { userId: USER_20, displayName: 'Bob' }],
      });
      assert.strictEqual(retry.created, false);
      assert.strictEqual(retry.topic.id, first.topic.id);
      assert.strictEqual(retry.topic.participants?.length, 2);

      // externalRef sensible à la casse ("task-42" != "Task-42")
      const otherCase = await topicSvc.createTopic({
        tenantId: TENANT_A,
        serviceName: 'tasks',
        title: 'Different case ref',
        externalRef: 'task-42',
        participants: [{ userId: USER_10 }],
      });
      assert.strictEqual(otherCase.created, true);
      assert.notStrictEqual(otherCase.topic.id, first.topic.id);

      // Simulation de race condition P2002 -> récupère le gagnant et fusionne les participants
      const winnerId = nextId++;
      p2002Winner = {
        id: winnerId,
        tenantId: TENANT_A,
        serviceName: 'tasks',
        title: 'Race Winner',
        externalRef: 'race-1',
        createdAt: new Date(),
        participants: [{ topicId: winnerId, userId: USER_10, displayName: 'Alice', joinedAt: new Date() }],
      };
      throwP2002Once = true;

      const raced = await topicSvc.createTopic({
        tenantId: TENANT_A,
        serviceName: 'tasks',
        title: 'Race Loser',
        externalRef: 'race-1',
        participants: [{ userId: USER_20, displayName: 'Bob' }],
      });
      assert.strictEqual(raced.created, false);
      assert.strictEqual(raced.topic.id, winnerId);
      assert.deepStrictEqual(
        (raced.topic.participants ?? []).map((p) => p.userId).sort(),
        [USER_10, USER_20].sort(),
      );
    });

    it('getUserTopics normalise serviceName, hydrate displayName et trie par dernière activité puis id desc', async () => {
      let receivedServiceName: string | undefined;
      let hydratedName: string | undefined;

      const t1Created = new Date('2026-12-01T10:00:00.000Z');
      const t2Created = new Date('2026-12-01T11:00:00.000Z');
      const t3Created = new Date('2026-12-01T11:00:00.000Z');
      const t1LastMsgAt = new Date('2026-12-01T12:00:00.000Z');

      const fakeRepo: Partial<TopicRepository> = {
        updateParticipantDisplayName: async (_userId, displayName) => {
          hydratedName = displayName;
          return { count: 1 };
        },
        findTopicsForUser: async (_userId, _tenantId, serviceName) => {
          receivedServiceName = serviceName;
          return [
            {
              id: 2,
              tenantId: TENANT_A,
              serviceName: 'tasks',
              title: 'No msg tie low id',
              externalRef: null,
              createdAt: t2Created,
              participants: [{ topicId: 2, userId: USER_10, displayName: 'Alice', joinedAt: t2Created }],
              messages: [],
            },
            {
              id: 1,
              tenantId: TENANT_A,
              serviceName: 'tasks',
              title: 'Old topic with newest msg',
              externalRef: 'ref-1',
              createdAt: t1Created,
              participants: [{ topicId: 1, userId: USER_10, displayName: 'Alice', joinedAt: t1Created }],
              messages: [
                {
                  id: 99n,
                  topicId: 1,
                  senderId: USER_20,
                  senderName: 'Bob',
                  content: 'Salut !',
                  isDeleted: false,
                  createdAt: t1LastMsgAt,
                  replyToMessageId: null,
                  replyToMessage: null,
                },
              ],
            },
            {
              id: 5,
              tenantId: TENANT_A,
              serviceName: 'tasks',
              title: 'No msg tie high id',
              externalRef: null,
              createdAt: t3Created,
              participants: [{ topicId: 5, userId: USER_10, displayName: 'Alice', joinedAt: t3Created }],
              messages: [],
            },
          ];
        },
      };

      const topicSvc = new TopicService(fakeRepo as TopicRepository);
      const list = await topicSvc.getUserTopics(USER_10.toUpperCase(), TENANT_A.toUpperCase(), '  Tasks  ', '  Alice  ');

      assert.strictEqual(receivedServiceName, 'tasks');
      assert.strictEqual(hydratedName, 'Alice');
      assert.deepStrictEqual(
        list.map((t) => t.id),
        [1, 5, 2],
        'Doit trier par dernier message desc, puis createdAt desc, puis id desc',
      );
      assert.strictEqual(list[0]?.lastMessage?.senderName, 'Bob');
      assert.strictEqual(list[1]?.lastMessage, null);
    });
  });

  describe('IdentityEventsConsumer (RabbitMQ retry & reconnect)', () => {
    const persisted = new Map<string, RevocationRecord>();
    let failUpsert = false;
    let blockUpsertPromise: Promise<void> | null = null;
    let removeCalls = 0;

    before(() => {
      configureRevocationStoreForTesting({
        async upsert(kind: RevocationKind, targetId: string, expiresAt: Date) {
          if (blockUpsertPromise) await blockUpsertPromise;
          if (failUpsert) throw new Error('DB_UNAVAILABLE');
          persisted.set(`${kind}:${targetId}`, { kind, targetId, expiresAt });
        },
        async remove(kind: RevocationKind, targetId: string) {
          removeCalls++;
          persisted.delete(`${kind}:${targetId}`);
        },
        async loadActive(now: Date) {
          for (const [key, row] of persisted.entries()) {
            if (row.expiresAt <= now) persisted.delete(key);
          }
          return [...persisted.values()];
        },
        async clearAll() {
          persisted.clear();
        },
      });
    });

    after(async () => {
      failUpsert = false;
      blockUpsertPromise = null;
      await clearRevocationsForTesting();
      configureRevocationStoreForTesting();
    });

    it('retourne null quand RABBITMQ_URL est absent', async () => {
      const fakeIo = { fetchSockets: async () => [] } as unknown as ChatServer;
      const handle = await startIdentityEventsConsumer(fakeIo, undefined, '');
      assert.strictEqual(handle, null);
    });

    it('réessaie après échec initial, traite session_revoked et reconnecte sur coupure', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });

      const sessionId = randomUUID().toLowerCase();
      let disconnected = false;
      const fakeIo = {
        fetchSockets: async () => [
          {
            data: { userId: USER_10, tenantId: TENANT_A, sessionId },
            emit: () => undefined,
            disconnect: () => {
              disconnected = true;
            },
          },
        ],
      } as unknown as ChatServer;

      let connectCalls = 0;
      let consumeHandler: ((msg: any) => void) | null = null;
      let closeListener: (() => void) | null = null;
      let channelCloseListener: (() => void) | null = null;

      t.mock.method(amqp, 'connect', async () => {
        connectCalls++;
        if (connectCalls === 1) throw new Error('ECONNREFUSED');
        const channel = {
          on: (event: string, cb: () => void) => {
            if (event === 'close') channelCloseListener = cb;
          },
          assertExchange: async () => undefined,
          assertQueue: async () => ({ queue: 'chat.identity-events' }),
          bindQueue: async () => undefined,
          consume: async (_q: string, handler: (msg: any) => void) => {
            consumeHandler = handler;
          },
          ack: () => undefined,
          nack: () => undefined,
        };
        return {
          on: (event: string, cb: () => void) => {
            if (event === 'close') closeListener = cb;
          },
          createChannel: async () => channel,
          close: async () => undefined,
        } as any;
      });

      const handle = await startIdentityEventsConsumer(fakeIo, undefined, 'amqp://127.0.0.1:5672');
      assert.ok(handle);
      assert.strictEqual(connectCalls, 1);

      t.mock.timers.tick(5000);
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(connectCalls, 2);
      assert.ok(consumeHandler);

      (consumeHandler as (msg: any) => void)({
        content: Buffer.from(JSON.stringify({
          type: 'identity.session_revoked',
          payload: { session_id: sessionId.toUpperCase(), user_id: USER_10, reason: 'admin_revoked' },
        })),
        fields: { routingKey: 'identity.session_revoked' },
      });
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(disconnected, true);

      // Le sid révoqué doit désormais être rejeté par verifyJwtToken (même avec un JWT valide)
      const revokedToken = jwt.sign(
        { sub: USER_10, tid: TENANT_A, sid: sessionId, membership: 'ACADEMICIAN', token_use: 'access', client_id: 'dev' },
        process.env.JWT_SECRET || 'dev-secret',
      );
      if (!process.env.JWT_JWKS_URL) {
        assert.strictEqual(await verifyJwtToken(revokedToken), null);
      }

      // Annulation du consumer (msg = null) -> relance une connexion
      (consumeHandler as (msg: any) => void)(null);
      t.mock.timers.tick(5000);
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(connectCalls, 3);

      // Fermeture du canal -> relance une connexion
      (channelCloseListener as (() => void) | null)?.();
      t.mock.timers.tick(5000);
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(connectCalls, 4);

      // Fermeture de la connexion -> relance une connexion
      (closeListener as (() => void) | null)?.();
      t.mock.timers.tick(5000);
      await new Promise((r) => setImmediate(r));
      assert.strictEqual(connectCalls, 5);

      await handle.close();
    });

    it("maintient le blocage d'un utilisateur désactivé même après un événement membership ACADEMICIAN", async (t) => {
      await clearRevocationsForTesting();
      let disconnectedCount = 0;
      const fakeIo = {
        fetchSockets: async () => [
          {
            data: { userId: USER_10, tenantId: TENANT_A },
            emit: () => undefined,
            disconnect: () => {
              disconnectedCount++;
            },
          },
        ],
      } as unknown as ChatServer;
      let consumeHandler: ((msg: any) => void) | null = null;
      let ackCalls = 0;
      let nackRequeueCalls = 0;
      let nackDropCalls = 0;

      t.mock.method(amqp, 'connect', async () => ({
        on: () => undefined,
        createChannel: async () => ({
          on: () => undefined,
          assertExchange: async () => undefined,
          assertQueue: async () => ({ queue: 'chat.identity-events' }),
          bindQueue: async () => undefined,
          consume: async (_q: string, handler: (msg: any) => void) => {
            consumeHandler = handler;
          },
          ack: () => {
            ackCalls++;
          },
          nack: (_msg: any, _allUpTo?: boolean, requeue?: boolean) => {
            if (requeue) nackRequeueCalls++;
            else nackDropCalls++;
          },
        }),
        close: async () => undefined,
      }) as any);

      const handle = await startIdentityEventsConsumer(fakeIo, undefined, 'amqp://127.0.0.1:5672');
      assert.ok(handle);
      assert.ok(consumeHandler);

      const hsSecret = 'unit-test-revocation-secret';
      const verify = createJwtVerifier({
        nodeEnv: 'development',
        jwtSecret: hsSecret,
        jwtIssuer: 'https://auth.odc.test',
        jwtAudience: 'odc-services',
      });
      const signForUser = (userId: string) =>
        jwt.sign(
          { sub: userId, tid: TENANT_A, membership: 'ACADEMICIAN', token_use: 'access', client_id: 'dev' },
          hsSecret,
        );

      const emitEvent = async (type: string, payload: Record<string, unknown>) => {
        (consumeHandler as (msg: any) => void)({
          content: Buffer.from(JSON.stringify({ type, payload })),
          fields: { routingKey: type },
        });
        await new Promise((r) => setImmediate(r));
      };

      // -1. JSON valide mais non-objet (null / []) -> nack sans requeue, pas de crash
      for (const raw of ['null', '[]']) {
        (consumeHandler as (msg: any) => void)({
          content: Buffer.from(raw),
          fields: { routingKey: 'identity.user_disabled' },
        });
        await new Promise((r) => setImmediate(r));
      }
      assert.strictEqual(nackDropCalls, 2);
      assert.strictEqual(ackCalls, 0);
      assert.strictEqual(nackRequeueCalls, 0);

      // 0. Échec de persistance -> déconnecte et bloque localement malgré l'erreur DB, mais nack(requeue=true)
      const disabledToken = signForUser(USER_10);
      failUpsert = true;
      await emitEvent('identity.user_disabled', { user_id: USER_10 });
      assert.strictEqual(disconnectedCount, 1);
      assert.strictEqual(await verify(disabledToken), null);
      assert.strictEqual(nackRequeueCalls, 1);
      assert.strictEqual(ackCalls, 0);
      failUpsert = false;

      // 1. Re-livraison réussie puis membership ACADEMICIAN -> reste bloqué
      await emitEvent('identity.user_disabled', { user_id: USER_10 });
      assert.strictEqual(ackCalls, 1);
      assert.strictEqual(await verify(disabledToken), null);

      await emitEvent('identity.user_membership_changed', { user_id: USER_10, membership: 'ACADEMICIAN' });
      assert.strictEqual(await verify(disabledToken), null);

      // Simule un redémarrage (restauration depuis le store persistant)
      await loadRevocations();
      assert.strictEqual(await verify(disabledToken), null);

      // 2. Utilisateur uniquement rétrogradé VISITOR puis promu ACADEMICIAN -> débloqué
      const membershipToken = signForUser(USER_20);
      await emitEvent('identity.user_membership_changed', { user_id: USER_20, membership: 'VISITOR' });
      assert.strictEqual(await verify(membershipToken), null);

      await emitEvent('identity.user_membership_changed', { user_id: USER_20, membership: 'ACADEMICIAN' });
      assert.strictEqual((await verify(membershipToken))?.userId, USER_20);

      await handle.close();
    });

    it('purge les révocations expirées sans qu’elles soient revérifiées', async () => {
      await clearRevocationsForTesting();
      const expiredSession = randomUUID();
      const activeSession = randomUUID();

      await revokeSession(expiredSession, 10);
      await revokeSession(activeSession, 60_000);
      assert.strictEqual(getRevocationCacheStatsForTesting().session, 2);

      pruneExpiredRevocationCache(Date.now() + 50);
      assert.strictEqual(getRevocationCacheStatsForTesting().session, 1);
    });

    it('sérialise les événements du même utilisateur pour éviter qu’un VISITOR lent n’écrase un ACADEMICIAN plus récent', async (t) => {
      await clearRevocationsForTesting();
      removeCalls = 0;
      const fakeIo = { fetchSockets: async () => [] } as unknown as ChatServer;
      let consumeHandler: ((msg: any) => void) | null = null;
      let ackCalls = 0;

      t.mock.method(amqp, 'connect', async () => ({
        on: () => undefined,
        createChannel: async () => ({
          on: () => undefined,
          assertExchange: async () => undefined,
          assertQueue: async () => ({ queue: 'chat.identity-events' }),
          bindQueue: async () => undefined,
          consume: async (_q: string, handler: (msg: any) => void) => {
            consumeHandler = handler;
          },
          ack: () => {
            ackCalls++;
          },
          nack: () => undefined,
        }),
        close: async () => undefined,
      }) as any);

      const handle = await startIdentityEventsConsumer(fakeIo, undefined, 'amqp://127.0.0.1:5672');
      assert.ok(handle);
      assert.ok(consumeHandler);

      let releaseVisitorWrite!: () => void;
      blockUpsertPromise = new Promise<void>((resolve) => {
        releaseVisitorWrite = resolve;
      });

      const dispatch = (type: string, payload: Record<string, unknown>) => {
        (consumeHandler as (msg: any) => void)({
          content: Buffer.from(JSON.stringify({ type, payload })),
          fields: { routingKey: type },
        });
      };

      // Déclenche VISITOR (bloqué sur l'écriture DB) puis ACADEMICIAN immédiatement après
      dispatch('identity.user_membership_changed', { user_id: USER_20, membership: 'VISITOR' });
      await new Promise((r) => setImmediate(r));
      dispatch('identity.user_membership_changed', { user_id: USER_20, membership: 'ACADEMICIAN' });
      await new Promise((r) => setImmediate(r));

      // ACADEMICIAN doit attendre la fin de VISITOR avant de nettoyer
      assert.strictEqual(removeCalls, 0);
      assert.strictEqual(ackCalls, 0);

      blockUpsertPromise = null;
      releaseVisitorWrite();
      await new Promise((r) => setTimeout(r, 20));

      assert.strictEqual(removeCalls, 1);
      assert.strictEqual(ackCalls, 2);

      const verify = createJwtVerifier({
        nodeEnv: 'development',
        jwtSecret: 'unit-test-order-secret',
        jwtIssuer: 'https://auth.odc.test',
        jwtAudience: 'odc-services',
      });
      const token = jwt.sign(
        { sub: USER_20, tid: TENANT_A, membership: 'ACADEMICIAN', token_use: 'access', client_id: 'dev' },
        'unit-test-order-secret',
      );
      assert.strictEqual((await verify(token))?.userId, USER_20);

      await handle.close();
    });

    it('révoque et déconnecte immédiatement une seconde session sans attendre une écriture lente de la première', async (t) => {
      await clearRevocationsForTesting();
      const sid1 = randomUUID().toLowerCase();
      const sid2 = randomUUID().toLowerCase();
      let sid2Disconnected = false;

      const fakeIo = {
        fetchSockets: async () => [
          {
            data: { userId: USER_20, tenantId: TENANT_A, sessionId: sid2 },
            emit: () => undefined,
            disconnect: () => {
              sid2Disconnected = true;
            },
          },
        ],
      } as unknown as ChatServer;
      let consumeHandler: ((msg: any) => void) | null = null;
      let ackCalls = 0;

      t.mock.method(amqp, 'connect', async () => ({
        on: () => undefined,
        createChannel: async () => ({
          on: () => undefined,
          assertExchange: async () => undefined,
          assertQueue: async () => ({ queue: 'chat.identity-events' }),
          bindQueue: async () => undefined,
          consume: async (_q: string, handler: (msg: any) => void) => {
            consumeHandler = handler;
          },
          ack: () => {
            ackCalls++;
          },
          nack: () => undefined,
        }),
        close: async () => undefined,
      }) as any);

      const handle = await startIdentityEventsConsumer(fakeIo, undefined, 'amqp://127.0.0.1:5672');
      assert.ok(handle);
      assert.ok(consumeHandler);

      let releaseFirstWrite!: () => void;
      blockUpsertPromise = new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });

      const dispatch = (payload: Record<string, unknown>) => {
        (consumeHandler as (msg: any) => void)({
          content: Buffer.from(JSON.stringify({ type: 'identity.session_revoked', payload })),
          fields: { routingKey: 'identity.session_revoked' },
        });
      };

      // Session 1 est bloquée sur son écriture DB, puis Session 2 du même user arrive
      dispatch({ session_id: sid1, user_id: USER_20 });
      await new Promise((r) => setImmediate(r));
      blockUpsertPromise = null;

      dispatch({ session_id: sid2, user_id: USER_20 });
      await new Promise((r) => setImmediate(r));

      // Session 2 doit déjà être bloquée localement, déconnectée et acquittée avant la fin de Session 1
      assert.strictEqual(sid2Disconnected, true);
      assert.strictEqual(ackCalls, 1);

      const verify = createJwtVerifier({
        nodeEnv: 'development',
        jwtSecret: 'unit-test-parallel-session-secret',
        jwtIssuer: 'https://auth.odc.test',
        jwtAudience: 'odc-services',
      });
      const sid2Token = jwt.sign(
        { sub: USER_20, tid: TENANT_A, sid: sid2, membership: 'ACADEMICIAN', token_use: 'access', client_id: 'dev' },
        'unit-test-parallel-session-secret',
      );
      assert.strictEqual(await verify(sid2Token), null);

      releaseFirstWrite();
      await new Promise((r) => setTimeout(r, 20));
      assert.strictEqual(ackCalls, 2);

      await handle.close();
    });
  });
});
