# Guide d'Évolution v2 — Frontend (`client/`)

Ce guide complète `guide_d_impl_mentation_frontend_micro_service_chat.md` et `guide_integration_identity_05_widget_frontend.md` pour l'équipe frontend (`client/`).

**Rappel des règles (`AGENTS.md`) :**
* Travaillez uniquement dans `client/` en **JavaScript / JSX pur** (aucun TypeScript dans `client/`).
* Toutes les clés API/Socket/postMessage restent en **`camelCase`** (source de vérité : `shared/contracts.ts` & `CONTRACT.md`).
* Ne jamais lire le JWT depuis l'URL (`?token=...` interdit) : uniquement via `window.postMessage`.

---

## 1. Vue d'ensemble des fonctionnalités v2

1. **Noms et avatars réels (`#1`) :** Résolution via `SET_PARTICIPANTS` (`postMessage` hôte) avec repli sur `MessageDTO.senderName` / `TopicSummaryDTO.participants[].displayName` et initiales.
2. **Fenêtre de chat complète sur `/embed/` :** Mode boîte de réception à deux panneaux (liste des salons + conversation active) avec bouton **Recharger** (Option A), tout en conservant `/embed/?topicId=<id>` pour le widget ciblé.
3. **Rafraîchissement transparent du JWT (`#4`) :** Renouvellement proactif (`exp - 60s`) et réactif (`401` / `connect_error`) sans perdre la session ni afficher **Réessayer** sur une simple expiration de 15 minutes.

---

## 2. Feuille de route par étapes

### Étape 1 : Noms & Avatars (`SET_PARTICIPANTS` + Fallback `senderName` / initiales)

* **Objectif :** Ne plus jamais afficher un UUID brut dans l'interface.
* **Indices & Directions :**
  * Dans `client/src/components/Chat.jsx` (écouteur `message` depuis `window.parent` avec vérification stricte d'origine `VITE_CHAT_PARENT_ORIGINS`) :
    * Ajoutez le support de `SET_PARTICIPANTS` (payload : `{ participants: Record<string, { name?: string, avatarUrl?: string, role?: string }> }` ou tableau `{ userId, name, avatarUrl }`).
  * Créez un petit helper pur (ex. `client/src/lib/participantDisplay.js`) qui résout un utilisateur selon cet ordre de priorité :
    1. Carte `participantsMap[userId]` reçue via `SET_PARTICIPANTS` (prioritaire car l'hôte peut fournir avatar et rôle à jour).
    2. `senderName` du message ou `displayName` du `TopicParticipant` (issu du JWT côté backend).
    3. Repli propre : `"Participant"` (jamais d'UUID brut).
  * Générez les **initiales** (1 ou 2 lettres) à partir du nom résolu pour l'avatar par défaut si `avatarUrl` est absent (`MessageList.jsx`, `UserList.jsx`).
  * Mettez aussi à jour `client/src/hostPreview.js` pour envoyer un `SET_PARTICIPANTS` de démonstration dans la page de prévisualisation.

---

### Étape 2 : Mode Fenêtre Complète sur `/embed/` (Option A + bouton Recharger)
* **Objectif :** Permettre d'ouvrir `/embed/` sans `?topicId=` pour afficher tous les salons de l'utilisateur.
* **Indices & Directions :**
  * **Routage de mode dans `Chat.jsx` :**
    * Si `?topicId=<nombre>` est présent : conservez le mode **salon unique** actuel (aucune barre latérale).
    * Si `topicId` est absent : activez le mode **boîte de réception complète** (optionnellement filtré par `?serviceName=...` si présent dans l'URL).
  * **Chargement de la liste (`GET ${API_BASE}/api/v1/topics`) :**
    * Appelez l'endpoint avec `Authorization: Bearer ${token}` dès que le JWT est reçu, lors d'un changement de salon, et au clic sur un bouton **Recharger** dans la barre latérale.
    * Sélectionnez automatiquement le premier salon (ou laissez un état vide propre s'il n'y en a aucun).
  * **Changement de salon sans fuite d'événements :**
    * Conservez l'`activeTopicId` courant dans une `useRef` (en plus du state) pour ignorer tout événement `room_joined`, `new_message` ou `message_deleted` qui concernerait un autre `topicId`.
    * À chaque clic sur un salon de la barre latérale, émettez `join_topic({ topicId })` et mettez à jour `Chat.css` pour une mise en page responsive à deux colonnes (liste à gauche, messages à droite, repli mobile propre).

---

### Étape 3 : Rafraîchissement transparent du JWT (15 min) (`chatAuth.js`, `socket.js`, `Chat.jsx`)
* **Objectif :** Renouveler le jeton silencieusement auprès de l'hôte avant ou lors de son expiration.
* **Indices & Directions :**
  * **Décodage de `exp` (`client/src/lib/chatAuth.js`) :**
    * Ajoutez un helper `getTokenExpiryMs(token)` qui lit `payload.exp * 1000` (en Base64URL, uniquement pour planifier le timer UI — la sécurité reste côté serveur).
  * **Renouvellement proactif (`CHAT_TOKEN_EXPIRING`) :**
    * Quand `SET_AUTH_TOKEN` arrive, programmez un `setTimeout` à `Math.max(0, expMs - Date.now() - 60_000)` pour envoyer `{ type: 'CHAT_TOKEN_EXPIRING' }` à `window.parent` (avec un minimum raisonnable pour éviter les boucles si le token expire déjà dans moins de 60s).
  * **Renouvellement réactif (`CHAT_AUTH_REQUIRED`) :**
    * Sur erreur HTTP `401` (`GET /topics`, `GET /messages`, `DELETE /messages`) **ou** sur `connect_error` Socket.io (`Invalid token` / `Missing token`), envoyez `{ type: 'CHAT_AUTH_REQUIRED' }` à l'hôte et attendez un nouveau `SET_AUTH_TOKEN`.
    * Quand le nouveau token arrive : mettez à jour `socket.auth = { token }`, appelez `socket.connect()` si déconnecté, et relancez la requête REST en attente une fois.
  * **Garde-fous critiques :**
    1. **Ne jamais boucler à l'infini :** Limitez à **1 tentative** par incident (si l'hôte renvoie exactement le même token ou ne répond pas dans un délai court, basculez vers l'écran d'erreur / **Réessayer**).
    2. **Respecter les révocations administratives :** Si la déconnexion vient de `error_event` avec `code` égal à `SESSION_REVOKED`, `USER_DISABLED` ou `USER_MEMBERSHIP_CHANGED`, ne demandez **pas** de rafraîchissement silencieux (l'utilisateur doit être informé qu'il est déconnecté).
  * Mettez à jour `CONTRACT.md` et `client/src/hostPreview.js` pour documenter et simuler `CHAT_TOKEN_EXPIRING` / `CHAT_AUTH_REQUIRED`.

---

### Étape 4 : Vérification
* **Tests unitaires frontend :** Ajoutez des tests Node dans `client/src/lib/*.test.js` pour `getTokenExpiryMs` et `participantDisplay`.
* **Commandes de validation :**
  * `npm --prefix client run lint`
  * `npm --prefix client run build`
  * Test manuel via `hostPreview` et dans l'iframe complète avec un token expirant ou un bouton **Recharger**.
