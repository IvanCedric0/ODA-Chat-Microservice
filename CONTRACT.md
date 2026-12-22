# Contrat d'Intégration — Micro-service Chat (`oda-chat-service`)

Accord sur les modalités de lancement du widget embarqué et d'appel au service de chat par les applications hôtes d'ODC Campus.

### URL de l'Iframe
- Via Traefik (`BASE_PATH=/api/chat`) : `/api/chat/embed/?topicId=<number>`
- En mode solo : `/embed/?topicId=<number>`
- **`topicId`** : extrait via `new URLSearchParams(window.location.search).get('topicId')`.

### Identifiants & Isolation Multi-tenant (ODC Campus)
- Tous les identifiants utilisateurs (`userId`, `senderId`, `participantIds`, `userIds`) sont des **UUID v4** (`string`) émis par le microservice `identity`.
- Chaque salon (`Topic`) est isolé par établissement via `tenantId` (`UUID`, issu de la claim `tid` du JWT ou fourni via `tenantId` / `X-Tenant-Id` à la création).

### Protocole `postMessage` du Widget
- L'application hôte transmet le JWT utilisateur via `{ type: 'SET_AUTH_TOKEN', token }`.
- Ne transmettez **jamais** le JWT dans l'URL de l'iframe.
- Le widget n'accepte les messages que depuis une origine exacte configurée dans `VITE_CHAT_PARENT_ORIGINS` et provenant de `window.parent`.
- Le widget annonce qu'il est prêt avec `{ type: 'CHAT_READY' }`.
- L'hôte peut envoyer le titre du salon avec `{ type: 'SET_TOPIC_INFO', topicId, title }`.
- L'hôte peut fournir et mettre à jour la liste des utilisateurs en ligne avec `{ type: 'SET_ONLINE_USERS', users: [{ id, name }] }` (où `id` est un UUID `string`).
- Le widget notifie l'hôte après connexion au salon avec `{ type: 'CHAT_JOIN', topicId, userId }` et au départ avec `{ type: 'CHAT_LEAVE', topicId, userId }`.

### Réponses aux messages
- `send_message` accepte le champ optionnel `replyToMessageId`, en plus de `topicId` et `content`.
- Le serveur vérifie que le message cité appartient au même salon, puis conserve cette relation en base.
- Chaque `MessageDTO` contient `replyTo`, égal à `null` pour un message normal ou à `{ id, senderId, content, isDeleted }` pour une réponse.
- L'aperçu cité est renvoyé avec les messages en direct et l'historique afin de rester visible après reconnexion ou rechargement.

### Tests & Swagger UI
- **Documentation Swagger :** [http://localhost:3000/docs](http://localhost:3000/docs) (pour créer des salons de test en un clic, sans avoir à demander).
### Endpoints & Socket.io derrière Traefik (`BASE_PATH=/api/chat`)
- **REST Service-à-Service (`x-service-key`) :**
  - `POST /api/chat/api/v1/topics` — body : `{ tenantId, serviceName, title, participants, externalRef? }`
  - `POST /api/chat/api/v1/topics/:topicId/participants` — body : `{participants: [{ userId, displayName? }]}`
  - `DELETE /api/chat/api/v1/topics/:topicId/participants/:userId`
- **REST Utilisateur (`Authorization: Bearer <jwt>`) :**
  - `GET /api/chat/api/v1/topics/:topicId/messages?limit=50&beforeId=...`
  - `GET /api/chat/api/v1/topics?serviceName=...`
  - `DELETE /api/chat/api/v1/messages/:messageId`
- **Socket.io :** path `/api/chat/socket.io` (auth `{ token }` dans `handshake.auth`).
- **Swagger UI :** `http://localhost/api/chat/docs` (ou `http://localhost:3000/docs` en solo).
