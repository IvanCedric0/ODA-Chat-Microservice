# Étape 5 — Coordination Widget Frontend (`client/`)

> **Rappel (`AGENTS.md`) :** cette étape touche `client/` (React 19 + JS/JSX, **sans TypeScript**). Les changements de PR #8 (`Chat.jsx` / `Chat.css`) ayant été mergés depuis `main`, toutes les références ci-dessous sont alignées avec cette version.

## Objectif
Rendre le widget `/embed/` compatible avec les **UUID** d'`identity` (avec normalisation en minuscules), avec la révocation temps réel, et avec le préfixe **`/api/chat`** derrière Traefik.

---

## 1. Identifiants utilisateurs UUID & claims `identity` dans le widget

### `client/src/components/Chat.jsx`
- **Ligne 56 (`authUserId`) :** remplacer `const authUserId = Number(authPayload.sub ?? authPayload.userId);` par une lecture chaîne normalisée :
  ```js
  const rawUserId = authPayload.sub ?? authPayload.userId;
  const authUserId = typeof rawUserId === 'string' && rawUserId.trim()
    ? rawUserId.trim().toLowerCase()
    : '';
  ```
- **Ligne 157 (`notifyHostPresence`) :** remplacer `Number.isInteger(authUserId)` par `Boolean(authUserId)`.
- **Lignes 562–565 (`currentUser`) :** remplacer `Number.isInteger(authUserId)` par `Boolean(authUserId)`, et profiter de la claim `name` fournie par `identity` en fallback avant `Utilisateur <id>` :
  ```js
  const authUserName = typeof authPayload.name === 'string' && authPayload.name.trim()
    ? authPayload.name.trim()
    : '';
  const currentUser = authUserId
    ? onlineUsers.find((user) => user.id === authUserId)
      || { id: authUserId, name: authUserName || `Utilisateur ${authUserId.slice(0, 8)}` }
    : null;
  ```
- **Déconnexion / révocation serveur (`error_event`, lignes 353–359) :** actuellement `error_event` est ignoré si `!isJoiningRoomRef.current`. En cas de révocation RabbitMQ (`SESSION_REVOKED`, `USER_DISABLED`, `USER_MEMBERSHIP_CHANGED`, `REMOVED_FROM_TOPIC`), afficher `message` dans `connectionError` et passer `connectionState` à `'disconnected'` même hors phase de join.
- *(Note PR #8 : `SET_TOPIC_INFO` (lignes 208–223) utilise `topicId` numérique, `createSystemMessage` (lignes 102–117) utilise `userId: null`, et `sortMessagesByTimestamp` compare `a.id - b.id` sur les IDs numériques de messages — ces ajouts restent déjà compatibles.)*

### `client/src/lib/chatAuth.js`
- Dans `getTrustedOnlineUsers` (lignes 63–64) : remplacer `!Number.isInteger(user.id) || user.id <= 0` par une validation chaîne UUID non vide, et normaliser `id` en `.toLowerCase()` (pour que `Map` / `===` coïncident toujours avec `senderId` et `authUserId`).

### `client/src/lib/socket.js`
- Dans `sendChatMessage` (ligne 23) : remplacer `!Number.isInteger(senderId)` par `typeof senderId !== 'string' || !senderId.trim()`.

### `client/src/hostPreview.js` & `client/host-preview.html`
- Dans `hostPreview.js` :
  - Écouteur `message` (`CHAT_JOIN` / `CHAT_LEAVE`, ligne 84) et `BroadcastChannel` (lignes 105–106) : valider `userId` / `data.user.id` comme `string` UUID non vide (normalisé `.toLowerCase()`) au lieu de `Number.isInteger(...) && ... > 0`.
  - **Bug existant à corriger en passant (ligne 131) :** `onlineUsers = rleadOnineUsers();` → `readOnlineUsers();`.
  - **Ligne 142 (`frame.src`) :** utiliser `import.meta.env.BASE_URL` (ex. `` `${window.location.origin}${import.meta.env.BASE_URL}?topicId=...` ``) au lieu de `/embed/` en dur, pour que `host-preview.html` marche aussi sous `/api/chat/embed/`.
- Dans `client/host-preview.html` (lignes 27–29) : mettre des UUID d'exemple cohérents avec `npm run tokens` dans `#online-users` et adapter le texte d'aide (« IDs numériques » → « UUIDs »).

---

## 2. Support de `BASE_PATH=/api/chat` côté build & runtime

### `client/vite.config.js`
- Rendre `base` configurable via `VITE_WIDGET_BASE` (ex. `process.env.VITE_WIDGET_BASE || '/embed/'` — déjà prévu dans `Dockerfile` avec `/api/chat/embed/`).

### Appels REST et Socket.io dans `client/`
- **Ligne 282 de `Chat.jsx` (`fetch('/api/v1/topics/...')`) :** préfixer par `const apiBasePath = (import.meta.env.VITE_API_BASE_PATH || '').replace(/\/+$/, '');` → `` `${apiBasePath}/api/v1/topics/${topicId}/messages?${query}` ``.
- **`createChatSocket` (`client/src/lib/socket.js`) :** passer `path: import.meta.env.VITE_SOCKET_PATH || '/socket.io'` à `io({ path, auth: { token, topicId }, autoConnect: false })`.
- **`VITE_CHAT_PARENT_ORIGINS` :** inclure `http://localhost` (origine Traefik) et les URLs exactes des apps hôtes autorisées.

---

## 3. Tests unitaires frontend & vérification

- Mettre à jour les IDs numériques (`34`, `35`, `99`) en UUIDs dans :
  - `client/src/lib/socket.test.js` (et ajouter un cas rejetant un `senderId` invalide)
  - `client/src/lib/messageMapper.test.js`
  - *(Optionnel recommandé)* ajouter des cas UUID dans un test pour `chatAuth.js` (`getTrustedOnlineUsers`).
- Commandes de vérification :
  ```bash
  node --test client/src/lib/*.test.js
  npm --prefix client run lint
  npm --prefix client run build
  ```
