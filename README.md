# Agent de fidélisation Biped

Chaque semaine, l'agent lit les données clients, repère ceux dont le dernier achat date de 9 mois ou plus
sans action prévue, calcule un score de risque et (prochaine étape) prépare la relance à valider.

## 1. Préparer les données (sur ton PC, jamais en ligne)

    pip install pandas
    python preparation/preparer_donnees.py "D:\ESD\M2\IA WEEK\TRI\1_UTILE"

Écrit `preparation/sortie/` : `clients.csv`, `achats.csv`, `interactions.csv` (pseudonymisés, codes C-001)
et `correspondance_PRIVE.csv` (codes vers noms réels) qui reste sur le PC et n'est jamais commité.

## 2. Base Supabase (schéma dans l historique des migrations du projet)

Projet `biped-agent` (Paris). Tables : clients, achats, interactions, agent_runs, relances.
La fonction SQL `fiches_clients(date)` fait le repérage et le score. Elle accepte une date passée :
c'est elle qui sert au test sur le passé (ex. `2025-12-01`).

Score sur 100 (v3, 30/11) : aucune action prévue 35, pas de contact depuis 6 mois 30, petit achat
(300 € ou moins) 25, pas de bilan dans les 6 mois après l'achat 10. Risque élevé à partir de 70.
Test au 01/12/2025 : 17 des 21 clients notés 70 ou plus sont bien partis.

## 3. Mettre en ligne (Vercel)

Importer le dépôt GitHub dans Vercel, puis ajouter les variables d'environnement :

| Variable | Où la trouver |
| --- | --- |
| SUPABASE_URL | `https://tybjtyrodwxylbgghsla.supabase.co` |
| SUPABASE_SERVICE_ROLE_KEY | Supabase > Project Settings > API Keys > service_role (secret) |
| ACCES_UTILISATEUR / ACCES_MOT_DE_PASSE | À choisir : identifiant demandé à l'ouverture de l'outil |
| CRON_SECRET | Une longue chaîne aléatoire : protège le lancement automatique du lundi |
| HUBSPOT_TOKEN | Optionnel : jeton d'application privée HubSpot (portail de test) pour créer les tâches |

La clé service_role reste côté serveur (Vercel), elle n'est jamais envoyée au navigateur ni commitée.

## 4. Ce que fait l'agent à chaque passage (lundi 7h, ou bouton « Lancer l'agent »)

1. Lit les fiches clients (Supabase).
2. Repère les clients à 9 mois ou plus de leur dernier achat sans action prévue.
3. Calcule le score de risque et ses raisons.
4. Rédige la relance avec l'un des 4 modèles (bilan + prochaine édition, reconquête, élargir à plus d'équipes,
   prochaine édition), remplis uniquement avec les faits de la fiche. Chaque nombre du texte est comparé à la
   fiche : une relance avec un chiffre inconnu est bloquée.
5. Met la relance dans la file `/relances`. Le commercial modifie, valide (création de la tâche HubSpot) ou rejette.
   L'agent n'envoie jamais d'e-mail lui-même.
