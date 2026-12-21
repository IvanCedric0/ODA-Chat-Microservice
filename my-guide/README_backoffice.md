# Maquette du backoffice du chat

## Objectif et état

Décrire un backoffice permettant aux administrateurs de gérer les salons et les services autorisés, avec isolation par établissement. C’est une maquette fonctionnelle : l’interface, les contrôles backend et les API d’administration restent à implémenter.

## 1. Frontend — `client/`

Le frontend présente les écrans et envoie les actions à l’API. Il ne décide jamais seul si un service ou un administrateur est autorisé.

```text
┌──────────────────────┬────────────────────────────────────────────────────────┐
│ Chat                 │ Backoffice                         Établissement ▾    │
│                      ├────────────────────────────────────────────────────────┤
│ Vue d’ensemble       │ Salons                                  [+ Nouveau]    │
│ Salons               │ [Rechercher un salon…] [Service ▾]                     │
│ Services autorisés   │                                                        │
│                      │ Salon                 Service       Membres  Activité  │
│                      │ Assistance compte     support       4        récente   │
│                      │ Questions générales   campus        12       récente   │
└──────────────────────┴────────────────────────────────────────────────────────┘
```

### Écran « Services autorisés »

```text
Services autorisés                                  [+ Enregistrer un service]

Service / intégration       Établissement       Accès
support-portal              Campus Nord          Autorisé  [Révoquer]
legacy-portal               Campus Nord          Refusé    [Autoriser]
```

- Afficher les services et leur état d’accès pour l’établissement sélectionné.
- Permettre à un administrateur autorisé d’accorder, refuser ou révoquer l’accès.
- Refuser l’accès par défaut à tout service qui n’a pas été explicitement autorisé.
- Confirmer les changements, surtout une révocation, et présenter un état « Accès refusé » si l’API renvoie un refus.
- Afficher des états de chargement, liste vide et erreur sans exposer de détails sensibles.

### Écrans « Salons » et « Détail du salon »

```text
Salon : Assistance compte                         [Modifier]
Service : support

Participants (4)                                  [+ Ajouter]
Nom / identifiant                                 [Retirer]
...

Conversation
[Historique des messages fourni par l’API]
```

- Lister les salons accessibles dans l’établissement courant, avec recherche par titre et filtre `serviceName`.
- Présenter le service, les participants et la dernière activité si l’API fournit ces données.
- Créer un salon, consulter sa fiche et gérer ses participants.
- Afficher l’historique uniquement si l’administrateur possède la permission requise.
- Ne jamais afficher un UUID à la place d’un nom disponible.
- Demander confirmation avant un retrait ou une action destructive.

## 2. Backend — `src/`

Le backend est l’autorité pour l’authentification, les permissions et l’isolation tenant.

- Vérifier le rôle administrateur et son accès à l’établissement pour chaque opération.
- Identifier chaque service avec un credential vérifié côté serveur, associé à un établissement et à des permissions explicites.
- Ne pas considérer `serviceName`, une origine HTTP ou un champ de requête comme preuve d’identité.
- Refuser par défaut les services non autorisés; appliquer l’autorisation aux routes REST et aux connexions Socket.io.
- Appliquer les révocations aux nouvelles requêtes et gérer les connexions existantes selon la politique de révocation.
- Journaliser l’administrateur, le service, l’établissement, l’action et l’horodatage.
- Ne jamais transmettre `x-service-key` au navigateur. Les credentials de service doivent être distincts et révocables par intégration; la clé globale actuelle ne distingue pas les services.

## 3. API — contrats et endpoints

Les endpoints ci-dessous sont une proposition à valider avant implémentation. Toute évolution devra être reportée dans `shared/contracts.ts` et `CONTRACT.md`, avec des champs en `camelCase`.

### API existante et limites

- `POST /api/v1/topics`, `POST /api/v1/topics/:topicId/participants` et `DELETE /api/v1/topics/:topicId/participants/:userId` sont protégés par `x-service-key`; ils ne peuvent pas être appelés directement depuis le frontend.
- `src/routes/topics.routes.ts` ne fournit actuellement pas de route `GET /api/v1/topics` pour lister les salons.
- Les routes de messages utilisent l’authentification utilisateur; elles ne constituent pas une API d’administration des services.

### API d’administration proposée

Toutes ces routes exigent un JWT administrateur. Le backend vérifie que l’administrateur peut agir sur le `tenantId` demandé.

| Méthode et route proposée | Usage |
|---|---|
| `GET /api/v1/admin/tenants/:tenantId/services` | Lister les intégrations et leur statut |
| `PUT /api/v1/admin/tenants/:tenantId/services/:serviceId/access` | Autoriser ou révoquer un service; body `{ isAuthorized }` |
| `GET /api/v1/admin/tenants/:tenantId/topics` | Lister les salons du tenant |
| `GET /api/v1/admin/tenants/:tenantId/topics/:topicId` | Consulter un salon et ses participants |
| `POST /api/v1/admin/tenants/:tenantId/topics` | Créer un salon |
| `POST /api/v1/admin/tenants/:tenantId/topics/:topicId/participants` | Ajouter des participants; body `{ userIds }` |
| `DELETE /api/v1/admin/tenants/:tenantId/topics/:topicId/participants/:userId` | Retirer un participant |

Les credentials de service doivent être provisionnés et vérifiés côté serveur, séparément des endpoints d’administration. Les appels REST et l’authentification Socket.io doivent appliquer le même statut d’autorisation du service.

## Hors périmètre

- Implémentation de l’interface, du backend ou des endpoints proposés.
- Suppression complète d’un salon.
- Modération administrative des messages.
- Statistiques globales ou export de données.

