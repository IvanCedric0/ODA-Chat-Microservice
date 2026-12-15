# Guide d'Évolution v2 — Backend (`oda-chat-service`)

Ce guide accompagne l'implémentation des évolutions backend décidées pour **ODC Campus** :
1. **Noms d'affichage des participants et expéditeurs** (`displayName` / `senderName` + auto-hydratation depuis le JWT).
2. **Création idempotente de salon** via `externalRef`.
3. **API de boîte de réception utilisateur** (`GET /api/v1/topics`) pour la fenêtre de chat complète.

---

## 1. Vue d'ensemble des responsabilités

| Fichier | Rôle dans cette v2 |
|---|---|
| `shared/contracts.ts` & `CONTRACT.md` | Source de vérité unique (`camelCase`) pour les nouveaux champs DTO et l'endpoint `GET /api/v1/topics` |
| `prisma/schema.prisma` | Colonnes `Topic.externalRef`, `TopicParticipant.displayName`, `Message.senderName` + contrainte unique |
| `src/services/auth.service.ts` | Extraire `displayName` depuis les claims JWT (`name`, sinon `email`) dans `AuthenticatedUser` |
| `src/repositories/topic.repo.ts` & `message.repo.ts` | Upsert idempotent (`externalRef`), merge de participants, liste des salons avec dernier message sans N+1 |
| `src/services/topic.service.ts` & `message.service.ts` | Règles métier (merge additif, auto-hydratation `displayName`, propagation `senderName`) |
| `src/routes/topics.routes.ts` | `POST /api/v1/topics` (`201` ou `200`) et `GET /api/v1/topics` (auth `Bearer`) |
| `src/sockets/socket.handler.ts` | Hydrater `displayName` à la connexion / `join_topic` et passer `senderName` à `postMessage` |

---

## 2. Feuille de route par étapes

### Étape 1 : Schéma Prisma & Contrats partagés
* **Objectif :** Poser le modèle de données et les types partagés avant de toucher aux services.
* **Indices & Directions :**
  * Dans `prisma/schema.prisma` :
    * Sur `Topic` : ajoutez `externalRef String? @map("external_ref") @db.VarChar(128)` et `@@unique([tenantId, serviceName, externalRef])`. *(En PostgreSQL, plusieurs lignes peuvent avoir `external_ref = NULL` sans collision.)*
    * Sur `TopicParticipant` : ajoutez `displayName String? @map("display_name") @db.VarChar(120)`.
    * Sur `Message` : ajoutez `senderName String? @map("sender_name") @db.VarChar(120)`.
  * Créez la migration SQL dans `prisma/migrations/<timestamp>_v2_names_and_external_ref/migration.sql` puis exécutez :
    * `npx prisma migrate deploy --config=prisma7.config.ts`
    * `npx prisma generate --config=prisma7.config.ts`
  * Dans `shared/contracts.ts` et `CONTRACT.md` (toujours en `camelCase`) :
    * Ajoutez `displayName?: string` à `AuthenticatedUser`.
    * Ajoutez `senderName?: string | null` à `MessageDTO`.
    * Ajoutez `externalRef?: string | null` à `TopicDTO` et `participants?: Array<{ userId: string; displayName?: string }>` en option sur la création/ajout de participants (tout en gardant `participantIds` rétrocompatible).
    * Définissez `TopicSummaryDTO` pour `GET /api/v1/topics` (id, `serviceName`, `title`, `externalRef`, `participants`, `lastMessage` optionnel).

---

### Étape 2 : Extraction JWT & Noms d'affichage (`auth.service.ts`, `mapper.ts`, `message.service.ts`)
* **Objectif :** Capturer le nom depuis le JWT lors des requêtes et éviter tout affichage d'UUID brut.
* **Indices & Directions :**
  * Dans `extractIdentityUser` (`src/services/auth.service.ts`), lisez `payload.name` (trim non vide), sinon `payload.email` (ou la partie avant `@`), et exposez-le sur `AuthenticatedUser.displayName`.
  * Quand un utilisateur envoie un message (`postMessage` via Socket.io ou futur REST), enregistrez `senderName` sur `Message` et exposez-le dans `toMessageDTO` (`src/services/mapper.ts`).
  * **Auto-hydratation (`self-healing`) :** Quand un utilisateur appelle `GET /api/v1/topics`, `GET /api/v1/topics/:id/messages`, ou réussit `join_topic` / `send_message`, si son `AuthenticatedUser.displayName` est connu, mettez à jour `TopicParticipant.displayName` s'il était encore `null` (ou différent).
  * En parallèle, autorisez l'application hôte à passer `{ userId, displayName }` lors de `POST /api/v1/topics` et `POST /api/v1/topics/:topicId/participants` pour que les noms soient disponibles avant même la première connexion des participants.

---

### Étape 3 : Création idempotente de salon (`externalRef`)
* **Objectif :** Garantir qu'un appel répété ou concurrent avec le même `(tenantId, serviceName, externalRef)` retourne le salon existant sans doublon.
* **Indices & Directions :**
  * Dans `src/routes/topics.routes.ts` (`POST /api/v1/topics`), acceptez `externalRef` (optionnel) dans le schéma OpenAPI/Fastify.
  * Dans `topic.repo.ts` / `topic.service.ts` :
    * Si `externalRef` est absent : création classique (`201`).
    * Si `externalRef` est présent : cherchez le salon par `(tenantId, serviceName, externalRef)`.
      * S'il existe déjà : ajoutez les éventuels nouveaux participants (`createMany` avec `skipDuplicates: true`, et mettez à jour les `displayName` manquants), puis renvoyez le salon avec le statut **`200`**.
      * **Piège de concurrence (TOCTOU) :** Deux requêtes simultanées peuvent toutes deux voir `null` puis tenter `create`. Interceptez l'erreur Prisma `P2002` (*unique constraint violation*), relisez le salon existant, fusionnez les participants, et renvoyez **`200`**.

---

### Étape 4 : Liste des salons utilisateur (`GET /api/v1/topics`)
* **Objectif :** Permettre au widget `/embed/` (et aux applications hôtes) de lister tous les salons d'un utilisateur connecté.
* **Indices & Directions :**
  * **Sécurité :** Contrairement à `POST /api/v1/topics` (protégé par `x-service-key`), `GET /api/v1/topics` doit utiliser `verifyUserToken(request.headers.authorization)` (`Authorization: Bearer <jwt>`).
  * **Cloisonnement strict :** Filtrez toujours par `tenantId: user.tenantId` **et** `participants: { some: { userId: user.userId } }`.
  * **Paramètre optionnel :** Supportez `?serviceName=...` pour permettre au portail d'afficher tous les services, ou à une app (ex. `tasks`) de filtrer les siens.
  * **Requête sans N+1 :** Utilisez `include: { participants: ..., messages: { orderBy: { id: 'desc' }, take: 1 } }`, puis triez côté service par date du dernier message (ou `createdAt` du salon s'il n'a aucun message).

---

### Étape 5 : Tests & Vérification
* **Tests à ajouter dans `src/tests/` :**
  * `step3-repositories.test.ts` : création avec `externalRef`, contrainte d'unicité `(tenantId, serviceName, externalRef)`, requêtes avec `lastMessage` et `displayName`.
  * `step4-services.test.ts` & `step5-api-socket.test.ts` :
    * `POST /api/v1/topics` idempotent (`201` puis `200`, ajout des nouveaux participants, gestion `P2002`).
    * `GET /api/v1/topics` : `401` sans JWT, `403` si `VISITOR`, isolation stricte par `tenantId` et appartenance, filtre `?serviceName=`.
    * Propagation de `senderName` et `displayName` dans `MessageDTO` et `TopicSummaryDTO`.
* **Commandes de validation :**
  * `npx tsc --noEmit`
  * `npm test`
  * `npm run build`
