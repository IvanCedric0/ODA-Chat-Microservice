# Micro-service Chat (`oda-chat-service`)

Micro-service de messagerie instantanée temps réel multi-tenant pour **ODC Campus**, conçu avec **Fastify 5**, **Socket.io**, **Prisma 7** (`@prisma/adapter-pg`), **PostgreSQL** (schéma `chat`), **RabbitMQ** (`amqplib`) et un widget embarqué **React 19** (`/embed/`).

- Port interne ODC Campus : `4007` (exposé via Traefik sous `BASE_PATH=/api/chat`)
- Contrat TypeScript partagé : [`shared/contracts.ts`](./shared/contracts.ts)
- Contrat d'intégration du widget : [`CONTRACT.md`](./CONTRACT.md)

---

## 1. Identité, Sécurité & Isolation Multi-tenant

- **Validation JWT stateless (`RS256` + JWKS) :** Les tokens utilisateur émis par `identity` sont vérifiés localement via `JWT_JWKS_URL` (`iss`, `aud`, `alg: RS256`, `typ: at+jwt`, `token_use: access`). Un fallback `HS256` (`JWT_SECRET`) existe uniquement hors production lorsque `JWT_JWKS_URL` est absent.
- **Identifiants UUID :** `userId` (`sub`), `senderId` et `tenantId` (`tid`) sont tous des **UUID v4** (`string`).
- **Règles d'accès :**
  - Les tokens machine (`client_credentials` où `sub === client_id`) sont refusés sur les routes/sockets utilisateur (`401`).
  - Les comptes non validés (`membership === "VISITOR"`, hors super-admin `pfa: true`) sont refusés (`403` en HTTP, `Forbidden: VISITOR account` sur Socket.io).
  - Chaque salon (`Topic`) est strictement isolé par `tenantId`.
- **Révocation temps réel (RabbitMQ) :** Lorsque `RABBITMQ_URL` est configuré, le service consomme l'exchange `odc.events` (queue `chat.identity-events`, avec reconnexion automatique toutes les 5s en cas d'indisponibilité/annulation) pour déconnecter immédiatement les sockets sur :
  - `identity.session_revoked`
  - `identity.user_disabled`
  - `identity.user_membership_changed` (passage à `VISITOR`)

---

## 2. Flux d'intégration pour les autres services ODC Campus

Toutes les routes et le JSON utilisent **`camelCase`**.

```text
[Service métier (ex: Tasks, Forum)]
   │
   ├── 1. POST /api/chat/api/v1/topics (x-service-key + tenantId) --> Retourne TopicDTO { id, tenantId, ... }
   │
[Application Front hôte]
   ├── Option A : <iframe> sur /api/chat/embed/?topicId=<id> + window.postMessage (SET_AUTH_TOKEN)
   └── Option B : Client Headless Socket.io (/api/chat/socket.io) + REST (/api/chat/api/v1/...)
```

### Étape 1 : Créer un salon privé (Service-à-Service)

Authentification requise : en-tête `x-service-key: <SERVICE_API_KEY>`.
Le `tenantId` (UUID de l'établissement) peut être fourni dans le body JSON et/ou via l'en-tête `X-Tenant-Id`.

```http
POST /api/chat/api/v1/topics
Content-Type: application/json
x-service-key: <SERVICE_API_KEY>

{
  "tenantId": "11111111-1111-4111-8111-111111111111",
  "serviceName": "tasks",
  "title": "Projet Sprint 1",
  "externalRef": "sprint-1",
  "participants": [
    { "userId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "displayName": "Alice" },
    { "userId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }
  ]
}
```

**Réponse `201 Created` (ou `200 OK` si `externalRef` existe déjà — `TopicDTO`) :**
```json
{
  "id": 42,
  "tenantId": "11111111-1111-4111-8111-111111111111",
  "serviceName": "tasks",
  "title": "Projet Sprint 1",
  "externalRef": "sprint-1",
  "participants": [
    { "userId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "displayName": "Alice" },
    { "userId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "displayName": null }
  ]
}
```

### Étape 2 : Gérer les participants (Service-à-Service)

En-tête requis : `x-service-key` (en-tête optionnel `X-Tenant-Id` pour scopage explicite par tenant).

- **Ajouter des membres :**
  ```http
  POST /api/chat/api/v1/topics/42/participants
  Content-Type: application/json
  x-service-key: <SERVICE_API_KEY>

  {
    "participants": [
      { "userId": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "displayName": "Charlie" }
    ]
  }
  ```
- **Retirer un membre** (expulse aussi immédiatement son socket du salon avec `REMOVED_FROM_TOPIC`) :
  ```http
  DELETE /api/chat/api/v1/topics/42/participants/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa
  x-service-key: <SERVICE_API_KEY>
  ```

---

## 3. Intégration Côté Front / Application Hôte

### Option A : Widget clé en main (`<iframe>` + `postMessage`)

Ne transmettez **jamais** le JWT dans l'URL de l'iframe (le widget supprime tout paramètre `token` éventuel et l'ignore).

```html
<iframe
  id="chat-iframe"
  src="http://localhost/api/chat/embed/?topicId=42"
  width="100%"
  height="600"
  style="border: none;"
></iframe>

<script>
  const frame = document.getElementById('chat-iframe');
  const CHAT_ORIGIN = 'http://localhost'; // Origine exacte du widget

  window.addEventListener('message', (event) => {
    if (event.origin !== CHAT_ORIGIN || event.source !== frame.contentWindow) return;

    if (event.data?.type === 'CHAT_READY') {
      frame.contentWindow.postMessage({ type: 'SET_AUTH_TOKEN', token: userAccessToken }, CHAT_ORIGIN);
      frame.contentWindow.postMessage({ type: 'SET_TOPIC_INFO', topicId: 42, title: 'Projet Sprint 1' }, CHAT_ORIGIN);
      frame.contentWindow.postMessage({
        type: 'SET_ONLINE_USERS',
        users: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Amira' }]
      }, CHAT_ORIGIN);
    }
  });
</script>
```

Voir [`CONTRACT.md`](./CONTRACT.md) pour la liste complète des messages `postMessage` (`SET_AUTH_TOKEN`, `SET_TOPIC_INFO`, `SET_ONLINE_USERS`, `CHAT_READY`, `CHAT_JOIN`, `CHAT_LEAVE`).

### Option B : Mode Headless (`socket.io-client` + REST)

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost', {
  path: '/api/chat/socket.io',
  auth: { token: userAccessToken },
});

socket.on('connect', () => {
  socket.emit('join_topic', { topicId: 42 });
});

socket.on('room_joined', ({ topicId, history }) => {
  console.log('Historique initial :', history);
});

socket.on('new_message', (message) => {
  console.log('Nouveau message :', message);
});

socket.on('message_deleted', ({ topicId, messageId }) => {
  console.log('Message supprimé :', messageId);
});

socket.on('error_event', ({ code, message }) => {
  console.error('Erreur chat :', code, message);
});

// Envoyer un message
socket.emit('send_message', { topicId: 42, content: 'Bonjour !' });

// Supprimer son propre message
socket.emit('delete_message', { topicId: 42, messageId: 10 });
```

---

## 4. Référence des Interfaces

*(Sous Traefik avec `BASE_PATH=/api/chat`, toutes les routes sont préfixées par `/api/chat`. En mode solo sans `BASE_PATH`, elles sont montées à la racine.)*

### Endpoints REST (Swagger UI sur `/api/chat/docs` ou `/docs`)

| Méthode | Route | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | État du serveur et ping PostgreSQL (`/api/chat/health` + `/health`) |
| `POST` | `/api/v1/topics` | `x-service-key` | Crée (ou retrouve via `externalRef`) un salon (`tenantId`, `serviceName`, `title`, `participants`) |
| `GET` | `/api/v1/topics` | `Bearer <jwt>` | Liste les salons de l'utilisateur connecté (filtre optionnel `?serviceName=`) |
| `POST` | `/api/v1/topics/:topicId/participants` | `x-service-key` | Ajoute des participants (`participants: [{ userId, displayName? }]`) |
| `DELETE` | `/api/v1/topics/:topicId/participants/:userId` | `x-service-key` | Retire un participant et l'expulse du salon Socket.io |
| `GET` | `/api/v1/topics/:topicId/messages` | `Bearer <jwt>` | Historique paginé (`limit` 1..100, `beforeId`) |
| `DELETE` | `/api/v1/messages/:messageId` | `Bearer <jwt>` | Suppression logique (auteur uniquement) + broadcast `message_deleted` |

### Événements Socket.io

- **Client -> Serveur :** `join_topic({ topicId })`, `send_message({ topicId, content })`, `delete_message({ topicId, messageId })`
- **Serveur -> Client :** `room_joined({ topicId, history })`, `new_message(MessageDTO)`, `message_deleted({ topicId, messageId })`, `error_event({ code, message })`

---

## 5. Variables d'environnement principales

| Variable | Exemple (ODC Campus Docker) | Description |
| :--- | :--- | :--- |
| `PORT` | `4007` | Port HTTP d'écoute (défaut `3000`) |
| `BASE_PATH` | `/api/chat` | Préfixe de montage sans `stripPrefix` (vide en mode solo) |
| `DATABASE_URL` | `postgresql://odc:odc@postgres:5432/odc_campus?schema=chat` | Connexion PostgreSQL (schéma isolé `chat`) |
| `SERVICE_API_KEY` | `dev-chat-service-key` | Clé partagée `x-service-key` pour la gestion des salons |
| `JWT_JWKS_URL` | `http://identity:4001/api/identity/.well-known/jwks.json` | Endpoint JWKS d'`identity` (**obligatoire en prod**) |
| `JWT_ISSUER` | `http://localhost/api/identity` | Claim `iss` attendue dans les JWT |
| `JWT_AUDIENCE` | `odc-campus` | Claim `aud` attendue dans les JWT |
| `JWT_SECRET` | — | Fallback `HS256` hors production si `JWT_JWKS_URL` est absent |
| `RABBITMQ_URL` | `amqp://rabbitmq:5672` | Bus `odc.events` (optionnel en dev solo) |
| `ALLOWED_ORIGINS` | `http://localhost` | Origines autorisées pour CORS et CSP `frame-ancestors` |

---

## 6. Développement Local (Mode Solo)

### Prérequis
- Node.js >= 20.x, npm, Docker (ou PostgreSQL >= 15.x)

### Installation & Base de données
```bash
npm install
npm --prefix client install
cp .env.example .env
cp client/.env.example client/.env.local

docker compose up -d
npx prisma migrate deploy --config=prisma7.config.ts
npx prisma generate --config=prisma7.config.ts
```

### Tests & Build
```bash
npm test                                # Suite backend (tsx --test)
node --test client/src/lib/*.test.js    # Tests unitaires widget
npm --prefix client run lint            # Lint frontend (oxlint)
npm run build                           # Compile TypeScript + build widget dans public/
```

### Lancement
```bash
npm run dev                             # Backend Fastify + Socket.io sur :3000
npm --prefix client run dev             # Vite dev server sur :5173 (proxy /api et /socket.io)
npm run tokens                          # Génère des JWT HS256 de dev avec UUIDs pour host-preview
```

- Host Preview (test manuel du widget) : `http://localhost:5173/embed/host-preview.html`
- Swagger UI : `http://localhost:3000/docs`
