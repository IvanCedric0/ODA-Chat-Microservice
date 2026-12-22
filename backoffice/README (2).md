# Chat admin : Back-office

Back-office d'administration d'une plateforme de chat **multi-tenant** (un tenant = un établissement/campus, par exemple *ODC Campus Abidjan*, *ODC Campus Bouaké*).

> Ce document est une proposition de structure déduite de la maquette « Paramètres du tenant ». Il est à valider et à adapter.

---

## 1. Modules

| Module | Rôle | Fonctions principales |
|---|---|---|
| **Tableau de bord** | Vue d'ensemble | Messages/jour, utilisateurs actifs, signalements en attente |
| **Salons** | Gestion des conversations | Créer, archiver, gérer les membres, règles par salon |
| **Modération** | Traitement des signalements | File d'attente, supprimer, avertir, bannir |
| **Utilisateurs** | Comptes | Liste, rôles, suspension, historique |
| **Audit** | Traçabilité | Journal des actions d'admin, filtres, export |
| **Paramètres** | Réglages du tenant | Débit, longueur, mots interdits, rétention, journalisation |

---

## 2. Écran « Paramètres du tenant »

Appliqués à **tous les salons de l'établissement**. Un sélecteur permet de choisir le campus.

| Paramètre | Contrôle | Valeur par défaut | Détail |
|---|---|---|---|
| Limite de débit | Curseur 5 à 120 | 30 / min | Messages par minute et par utilisateur |
| Longueur maximale | Curseur 200 à 5000 | 2000 | Caractères par message |
| Mots interdits | Pastilles + champ de saisie | spam, arnaque, gratuit | Le message contenant un mot interdit est refusé |
| Rétention automatique | Liste (90, 180 jours…) + interrupteur | 180 jours | Supprime les anciens messages |
| Journaliser les modérations | Interrupteur **verrouillé** (activé) | activé | Obligatoire pour les admins |

Actions : **Annuler** / **Enregistrer**.

---

## 3. Multi-tenant

- Chaque donnée métier porte un `tenant_id`.
- Toute requête est filtrée par le tenant courant (middleware dédié).
- Le sélecteur de campus change le tenant courant de l'admin.

---

## 4. Modèle de données

```
tenants         (id, nom, créé_le)
tenant_settings (tenant_id, rate_limit, max_length, retention_days,
                 retention_enabled, audit_enabled = true)
banned_words    (id, tenant_id, mot)
users           (id, tenant_id, nom, email, statut)
roles           (id, nom)
user_roles      (user_id, role_id)
rooms           (id, tenant_id, nom, archivé)
room_members    (room_id, user_id)
messages        (id, room_id, user_id, contenu, créé_le, supprimé)
reports         (id, message_id, signalé_par, motif, statut, traité_par)
audit_logs      (id, tenant_id, acteur_id, action, cible, détails, date)
```

---

## 5. Rôles et permissions

| Rôle | Périmètre |
|---|---|
| **Super-admin** | Tous les tenants |
| **Admin de tenant** | Tout sur son campus, y compris Paramètres |
| **Modérateur** | Modération, Utilisateurs (lecture) ; pas de Paramètres |
| **Auditeur** | Audit en lecture seule |

**Règle imposée :** chaque action de modération est journalisée, sans option de désactivation.

---

## 6. API (exemples)

```
GET    /tenants/:id/settings
PUT    /tenants/:id/settings

GET    /tenants/:id/banned-words
POST   /tenants/:id/banned-words
DELETE /tenants/:id/banned-words/:wordId

GET    /rooms
POST   /rooms
PATCH  /rooms/:id

GET    /reports?statut=ouvert
POST   /reports/:id/resolve

GET    /users
PATCH  /users/:id/suspend

GET    /audit-logs?acteur=&action=&du=&au=
```

---

## 7. Arborescence du projet

```
backoffice/
├── frontend/
│   ├── components/    # Sidebar, SettingRow, Toggle, Chip, TenantSelect
│   ├── pages/         # dashboard, rooms, moderation, users, audit, settings
│   ├── services/      # appels API
│   └── auth/          # session, garde de rôles
├── backend/
│   ├── routes/
│   ├── controllers/
│   ├── services/
│   ├── middleware/    # auth, tenant, permissions, audit
│   └── models/
├── database/
│   └── migrations/
└── README.md
```

---

## 8. Ordre de construction conseillé

1. Authentification, rôles et gestion du tenant courant.
2. Journal d'audit (transversal, à mettre en place tôt).
3. **Paramètres** (déjà maquetté, sert de modèle pour les autres écrans).
4. Utilisateurs, puis Salons.
5. Modération.
6. Tableau de bord (agrège les données des autres modules).

---

## 9. Points d'amélioration de la maquette

- Le sélecteur de campus est tronqué (« ODC Campus Abidja ») : élargir le champ.
- Curseurs peu lisibles : colorer la portion à gauche du pouce.
- Interrupteur de rétention ambigu : griser la liste de durée quand il est désactivé.
- Interrupteur « Journaliser » verrouillé : l'indiquer visuellement (cadenas, opacité réduite).
- Améliorer le contraste du texte des entrées du menu latéral.

---

## 10. À définir

- Stack technique (par exemple React + Node, Laravel, Django).
- Mode d'authentification (SSO de l'établissement, email/mot de passe).
- Politique de conservation des journaux d'audit.
