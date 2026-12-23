import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { topicRepository } from '../repositories/topic.repo.js';
import { messageRepository } from '../repositories/message.repo.js';
import { prisma } from '../config/prisma.js';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OUTSIDER_USER = '99999999-9999-4999-8999-999999999999';
const PAGINATION_USER_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PAGINATION_USER_2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

describe('Étape 3 : Tests Couche Repositories (TopicRepository & MessageRepository)', () => {
  let createdTopicId: number;
  let firstMessageId: bigint;
  let secondMessageId: bigint;
  let thirdMessageId: bigint;

  before(async () => {
    // Vérification de la disponibilité de PostgreSQL avant de lancer les tests
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err: any) {
      throw new Error(
        `Impossible de se connecter à PostgreSQL (${err.message}). ` +
        `Assurez-vous que Docker tourne bien avec "docker compose up -d".`
      );
    }
  });

  after(async () => {
    // Nettoyage complet : supprimer le topic supprime en cascade participants et messages
    if (createdTopicId) {
      try {
        await prisma.topic.delete({ where: { id: createdTopicId } });
      } catch {
        // Ignorer si déjà supprimé
      }
    }
    await prisma.$disconnect();
  });

  // 1. Tests de TopicRepository
  describe('TopicRepository', () => {
    it('doit créer un salon avec participants imbriqués (createTopicWithParticipants)', async () => {
      const topic = await topicRepository.createTopicWithParticipants({
        tenantId: TENANT_A,
        serviceName: 'forum',
        title: 'Salon Test Repositories',
        participants: [{ userId: USER_1 }, { userId: USER_2 }]
      });

      assert.ok(topic, 'Le topic doit être retourné');
      assert.ok(typeof topic.id === 'number' && topic.id > 0, 'Le topic doit avoir un ID numérique auto-incrémenté');
      assert.strictEqual(topic.tenantId, TENANT_A);
      assert.strictEqual(topic.serviceName, 'forum');
      assert.strictEqual(topic.title, 'Salon Test Repositories');

      createdTopicId = topic.id;

      // Vérifier que les participants ont bien été insérés
      const count = await prisma.topicParticipant.count({ where: { topicId: createdTopicId } });
      assert.strictEqual(count, 2, 'Il doit y avoir exactement 2 participants créés');
    });

    it('doit retrouver un salon par son ID et respecter le filtre tenantId (findTopicById)', async () => {
      const found = await topicRepository.findTopicById(createdTopicId);
      assert.ok(found, 'Le topic existant doit être retrouvé');
      assert.strictEqual(found?.id, createdTopicId);
      assert.strictEqual(found?.title, 'Salon Test Repositories');

      const foundInTenantA = await topicRepository.findTopicById(createdTopicId, TENANT_A);
      assert.ok(foundInTenantA, 'Le topic doit être retrouvé dans son propre tenant');

      const foundInTenantB = await topicRepository.findTopicById(createdTopicId, TENANT_B);
      assert.strictEqual(foundInTenantB, null, 'Un topic d\'un autre tenant doit retourner null');

      const foundWithParticipantsTenantB = await topicRepository.findTopicByIdWithParticipants(createdTopicId, TENANT_B);
      assert.strictEqual(foundWithParticipantsTenantB, null, 'findTopicByIdWithParticipants doit aussi isoler par tenant');

      // Test avec un ID inexistant
      const notFound = await topicRepository.findTopicById(999999);
      assert.strictEqual(notFound, null, 'Un ID inexistant doit retourner null');
    });

    it('doit vérifier l\'appartenance d\'un utilisateur au salon (isParticipant)', async () => {
      // USER_1 et USER_2 sont membres
      const isMember1 = await topicRepository.isParticipant(createdTopicId, USER_1);
      const isMember2 = await topicRepository.isParticipant(createdTopicId, USER_2);
      assert.strictEqual(isMember1?.userId, USER_1, 'USER_1 doit être reconnu comme participant');
      assert.strictEqual(isMember2?.userId, USER_2, 'USER_2 doit être reconnu comme participant');

      // OUTSIDER_USER n'est pas membre
      const isNotMember = await topicRepository.isParticipant(createdTopicId, OUTSIDER_USER);
      assert.strictEqual(isNotMember, null, 'Un utilisateur non inscrit doit retourner null');
    });

    it('doit ajouter des participants en ignorant les doublons sans planter (addParticipants avec skipDuplicates)', async () => {
      // USER_2 est déjà dans le salon, USER_3 est nouveau
      const result = await topicRepository.addParticipants(createdTopicId, [{ userId: USER_2 }, { userId: USER_3, displayName: 'User 3' }]);

      assert.ok(result, 'L\'opération doit réussir sans lever d\'erreur P2002');
      assert.strictEqual(result.count, 1, 'Seul 1 participant (USER_3) doit avoir été inséré');

      // Vérifier que USER_3 est maintenant membre
      const isMember3 = await topicRepository.isParticipant(createdTopicId, USER_3);
      assert.strictEqual(isMember3?.userId, USER_3, 'Le nouveau membre USER_3 doit être présent');
      assert.strictEqual(isMember3?.displayName, 'User 3');
    });

    it('doit supprimer un participant du salon (deleteParticipant)', async () => {
      await topicRepository.deleteParticipant(createdTopicId, USER_3);

      const stillMember = await topicRepository.isParticipant(createdTopicId, USER_3);
      assert.strictEqual(stillMember, null, 'Le membre USER_3 ne doit plus être dans le salon');
    });

    it('doit appliquer la contrainte unique externalRef par (tenantId, serviceName) tout en autorisant NULL et cross-tenant', async () => {
      const ref = `task-repo-${Date.now()}`;
      const cleanupIds: number[] = [];

      try {
        const t1 = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'tasks',
          title: 'Task Ref A',
          externalRef: ref,
          participants: [{ userId: USER_1, displayName: 'Alice' }],
        });
        cleanupIds.push(t1.id);

        // Même (tenantId, serviceName, externalRef) -> doit violer la contrainte unique P2002
        await assert.rejects(
          () =>
            topicRepository.createTopicWithParticipants({
              tenantId: TENANT_A,
              serviceName: 'tasks',
              title: 'Duplicate Ref A',
              externalRef: ref,
              participants: [{ userId: USER_1 }],
            }),
          (err: any) => err?.code === 'P2002',
        );

        // Même (serviceName, externalRef) dans TENANT_B -> autorisé
        const tB = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_B,
          serviceName: 'tasks',
          title: 'Task Ref B',
          externalRef: ref,
          participants: [{ userId: USER_1 }],
        });
        cleanupIds.push(tB.id);

        // Deux salons sans externalRef (NULL) dans le même (tenantId, serviceName) -> autorisés
        const nullA = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'tasks',
          title: 'Adhoc 1',
          participants: [{ userId: USER_1 }],
        });
        const nullB = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'tasks',
          title: 'Adhoc 2',
          participants: [{ userId: USER_1 }],
        });
        cleanupIds.push(nullA.id, nullB.id);

        const foundA = await topicRepository.findByExternalRef(TENANT_A, 'tasks', ref);
        const foundB = await topicRepository.findByExternalRef(TENANT_B, 'tasks', ref);
        assert.strictEqual(foundA?.id, t1.id);
        assert.strictEqual(foundB?.id, tB.id);
      } finally {
        if (cleanupIds.length > 0) {
          await prisma.topic.deleteMany({ where: { id: { in: cleanupIds } } });
        }
      }
    });

    it('doit lister les salons d’un utilisateur isolés par tenant/service avec dernier message et hydrater displayName', async () => {
      const cleanupIds: number[] = [];
      try {
        const tTasks = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'tasks',
          title: 'Inbox Tasks',
          participants: [{ userId: USER_1 }, { userId: USER_2, displayName: 'Bob Initial' }],
        });
        const tEval = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'evaluation',
          title: 'Inbox Eval',
          participants: [{ userId: USER_1 }],
        });
        const tOtherTenant = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_B,
          serviceName: 'tasks',
          title: 'Other Tenant',
          participants: [{ userId: USER_1 }],
        });
        const tNotMember = await topicRepository.createTopicWithParticipants({
          tenantId: TENANT_A,
          serviceName: 'tasks',
          title: 'Not Member',
          participants: [{ userId: USER_2 }],
        });
        cleanupIds.push(tTasks.id, tEval.id, tOtherTenant.id, tNotMember.id);

        const m1 = await messageRepository.createMessage({
          topicId: tTasks.id,
          senderId: USER_1,
          senderName: 'Alice',
          content: 'Premier message inbox',
        });
        const m2 = await messageRepository.createMessage({
          topicId: tTasks.id,
          senderId: USER_2,
          senderName: 'Bob',
          content: 'Réponse la plus récente',
          replyToMessageId: Number(m1.id),
        });

        await topicRepository.updateParticipantDisplayName(USER_1, 'Alice Hydrated');

        const allTenantA = await topicRepository.findTopicsForUser(USER_1, TENANT_A);
        const idsAll = allTenantA.map((t) => t.id);
        assert.ok(idsAll.includes(tTasks.id));
        assert.ok(idsAll.includes(tEval.id));
        assert.ok(!idsAll.includes(tOtherTenant.id), 'Ne doit pas inclure un autre tenant');
        assert.ok(!idsAll.includes(tNotMember.id), 'Ne doit pas inclure un salon sans appartenance');

        const tasksOnly = await topicRepository.findTopicsForUser(USER_1, TENANT_A, 'tasks');
        assert.strictEqual(tasksOnly.length, 1);
        assert.strictEqual(tasksOnly[0]?.id, tTasks.id);
        assert.strictEqual(tasksOnly[0]?.messages.length, 1, 'Ne doit renvoyer que le dernier message');
        assert.strictEqual(tasksOnly[0]?.messages[0]?.id, m2.id);
        assert.strictEqual(tasksOnly[0]?.messages[0]?.replyToMessage?.id, m1.id);
        assert.strictEqual(tasksOnly[0]?.messages[0]?.senderName, 'Bob');

        // Vérifie que USER_1 a été mis à jour partout sans écraser USER_2
        const p1 = tasksOnly[0]?.participants.find((p) => p.userId === USER_1);
        const p2 = tasksOnly[0]?.participants.find((p) => p.userId === USER_2);
        assert.strictEqual(p1?.displayName, 'Alice Hydrated');
        assert.strictEqual(p2?.displayName, 'Bob Initial');
      } finally {
        if (cleanupIds.length > 0) {
          await prisma.topic.deleteMany({ where: { id: { in: cleanupIds } } });
        }
      }
    });
  });

  // 2. Tests de MessageRepository
  describe('MessageRepository', () => {
    it('doit créer et persister des messages (createMessage)', async () => {
      const msg1 = await messageRepository.createMessage({
        topicId: createdTopicId,
        senderId: USER_1,
        content: 'Premier message'
      });
      firstMessageId = msg1.id;

      const msg2 = await messageRepository.createMessage({
        topicId: createdTopicId,
        replyToMessageId: Number(firstMessageId),
        senderId: USER_2,
        content: 'Deuxième message'
      });
      secondMessageId = msg2.id;

      const msg3 = await messageRepository.createMessage({
        topicId: createdTopicId,
        senderId: USER_1,
        content: 'Troisième message'
      });
      thirdMessageId = msg3.id;

      assert.ok(firstMessageId > 0n, 'Le message 1 doit avoir un ID BigInt');
      assert.ok(secondMessageId > firstMessageId, 'Les IDs doivent être séquentiels');
      assert.ok(thirdMessageId > secondMessageId, 'Le message 3 a le plus grand ID');
      assert.strictEqual(msg1.isDeleted, false, 'isDeleted doit valoir false par défaut');
    });

    it('doit retrouver un message par son ID (findMessageById)', async () => {
      const found = await messageRepository.findMessageById(firstMessageId);
      assert.ok(found, 'Le message doit être retrouvé');
      assert.strictEqual(found?.content, 'Premier message');
      assert.strictEqual(found?.senderId, USER_1);

      // ID inexistant
      const notFound = await messageRepository.findMessageById(99999999n);
      assert.strictEqual(notFound, null, 'Un ID inconnu doit retourner null');
    });

    it('doit récupérer l\'historique trié par date décroissante (findMessagesByTopic sans beforeId)', async () => {
      const messages = await messageRepository.findMessagesByTopic({
        topicId: createdTopicId,
        limit: 50
      });

      assert.strictEqual(messages.length, 3, 'Doit retourner les 3 messages créés');
      // Le plus récent (troisième) doit être en premier
      assert.strictEqual(messages[0]?.id, thirdMessageId);
      assert.strictEqual(messages[1]?.id, secondMessageId);
      assert.strictEqual(messages[2]?.id, firstMessageId);
      assert.strictEqual(messages[1]?.replyToMessage?.id, firstMessageId);
      assert.strictEqual(messages[1]?.replyToMessage?.content, 'Premier message');
    });

    it('doit respecter la limite de pagination (findMessagesByTopic avec limit)', async () => {
      const messages = await messageRepository.findMessagesByTopic({
        topicId: createdTopicId,
        limit: 2
      });

      assert.strictEqual(messages.length, 2, 'Doit retourner exactement 2 messages');
      assert.strictEqual(messages[0]?.id, thirdMessageId);
      assert.strictEqual(messages[1]?.id, secondMessageId);
    });

    it('doit paginer avec beforeId (messages plus anciens que beforeId)', async () => {
      // On demande les messages situés avant le troisième message
      const messages = await messageRepository.findMessagesByTopic({
        topicId: createdTopicId,
        beforeId: thirdMessageId,
        limit: 10
      });

      assert.strictEqual(messages.length, 2, 'Doit retourner 2 messages plus anciens que thirdMessageId');
      assert.strictEqual(messages[0]?.id, secondMessageId);
      assert.strictEqual(messages[1]?.id, firstMessageId);
    });

    it('doit paginer de façon déterministe sans sauter de message même avec des timestamps identiques (P1 fix)', async () => {
      // Salon dédié pour isoler complètement ce test des autres messages
      const dedicatedTopic = await topicRepository.createTopicWithParticipants({
        tenantId: TENANT_A,
        serviceName: 'forum',
        title: 'Salon Dédié Test Pagination',
        participants: [{ userId: PAGINATION_USER_1 }, { userId: PAGINATION_USER_2 }]
      });

      try {
        const sameTimestamp = new Date('2026-11-20T12:00:00.000Z');

        const m1 = await prisma.message.create({
          data: { topicId: dedicatedTopic.id, senderId: PAGINATION_USER_1, content: 'same-time-1', createdAt: sameTimestamp }
        });
        const m2 = await prisma.message.create({
          data: { topicId: dedicatedTopic.id, senderId: PAGINATION_USER_1, content: 'same-time-2', createdAt: sameTimestamp }
        });
        const m3 = await prisma.message.create({
          data: { topicId: dedicatedTopic.id, senderId: PAGINATION_USER_1, content: 'same-time-3', createdAt: sameTimestamp }
        });

        // Pagination page par page (limit: 1)
        const page1 = await messageRepository.findMessagesByTopic({
          topicId: dedicatedTopic.id,
          limit: 1
        });
        assert.strictEqual(page1.length, 1);
        assert.strictEqual(page1[0]?.id, m3.id, 'Page 1 doit renvoyer le plus grand ID (m3)');

        const page2 = await messageRepository.findMessagesByTopic({
          topicId: dedicatedTopic.id,
          limit: 1,
          beforeId: m3.id
        });
        assert.strictEqual(page2.length, 1);
        assert.strictEqual(page2[0]?.id, m2.id, 'Page 2 doit renvoyer m2 sans le sauter');

        const page3 = await messageRepository.findMessagesByTopic({
          topicId: dedicatedTopic.id,
          limit: 1,
          beforeId: m2.id
        });
        assert.strictEqual(page3.length, 1);
        assert.strictEqual(page3[0]?.id, m1.id, 'Page 3 doit renvoyer m1 sans le sauter');

        const page4 = await messageRepository.findMessagesByTopic({
          topicId: dedicatedTopic.id,
          limit: 1,
          beforeId: m1.id
        });
        assert.strictEqual(page4.length, 0, 'Page 4 après le dernier message doit être vide');
      } finally {
        await prisma.topic.delete({ where: { id: dedicatedTopic.id } });
      }
    });

    it('doit effectuer une suppression logique (softDeleteMessage sans supprimer la ligne)', async () => {
      // Suppression logique du deuxième message
      const updated = await messageRepository.softDeleteMessage(secondMessageId);
      assert.strictEqual(updated.isDeleted, true, 'isDeleted doit passer à true');

      // Vérifier que la ligne SQL existe toujours
      const stillInDb = await messageRepository.findMessageById(secondMessageId);
      assert.ok(stillInDb, 'Le message doit toujours exister en base');
      assert.strictEqual(stillInDb?.isDeleted, true, 'isDeleted doit être persistant en base');
      assert.strictEqual(stillInDb?.content, 'Deuxième message', 'Le contenu est conservé');
    });
  });
});
