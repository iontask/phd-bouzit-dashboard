# Espace privé de suivi doctoral — Agile Kanban & Pointage

Application web **minimaliste, responsive et privée**, hébergée sur **GitHub Pages** via **GitHub Actions**, avec synchronisation temps réel sur **Cloud Firestore** et **authentification Google SSO exclusive** pour l'encadrant et la doctorante.

- **Application en ligne** : https://iontask.github.io/phd-bouzit-dashboard/
- **Guide d'activation Firebase (5 min)** : [FIREBASE_SETUP.md](FIREBASE_SETUP.md)
- **Règles de sécurité serveur** : [firebase/firestore.rules](firebase/firestore.rules)
- **Clé `apiKey` Firebase Web** : identifiant client public par conception (aucun droit d'accès) ; sécurité réelle = Firestore Rules + domaine autorisé `iontask.github.io` + clé restreinte par référence HTTP — voir [FIREBASE_SETUP.md § 4bis](FIREBASE_SETUP.md) pour la résolution d'une éventuelle alerte GitHub Secret Scanning.

## Fonctionnalités

- **Accès strictement privé** : lecture et écriture bloquées côté serveur via Cloud Firestore Security Rules (`email_verified == true` + liste blanche de 2 comptes Gmail).
- **Sidebar dynamique (inspirée d'OpenBoard)** : navigation groupée et repliable (*Pilotage · Agile · Suivi · Valorisation*), badges de comptage en temps réel, mode rail icon-only (Ctrl+B) sur bureau et tiroir off-canvas sur mobile, préférences mémorisées.
- **Éléments de gestion de projet** : vues *Échéances* (retard / semaine / mois / plus tard), *Mes tâches* (focus par rôle), *Archive* (restauration en un clic, historique conservé), *Historique d'activité* pleine page, frise *Historique des modifications* dans le tiroir tâche, et **palette de commandes Ctrl+K** (recherche globale tâches/publications/brevets/risques + actions rapides).
- **Vue Calendrier** : grille mensuelle navigable (semaines commençant lundi) avec tâches à échéance, réunions, communications et publications colorées par type, indicateur « S№ · Mois n/36 » et jour courant surligné.
- **Mode Gantt 36 mois** : frise S1→S6 sur 36 cellules mensuelles, barres colorées par statut Kanban avec remplissage d'avancement, glissement planifié→révisé, ligne rouge « Aujourd'hui », filtres (axe / responsable / semestre / masquer terminées) et défilement horizontal sur mobile.
- **Vue Timeline semestrielle** : frise interactive S1→S6 (+ *Post-thèse*) avec compte à rebours jusqu'à la soutenance M36, jalons de thèse/chapitres/soutenance, livraison d'articles avec indicateur de marge PI, filtres et bouton *« + Nouveau jalon »*.
- **Tableau Kanban agile** : 5 colonnes (*À faire, En cours, En revue, Bloqué, Terminé*), filtrage par semestre/axe/recherche, glisser-déposer bureau et sélecteur rapide mobile.
- **Tâches & sous-tâches** : tiroir latéral éditable avec gestion complète des sous-tâches, calcul automatique du `%` d'avancement, liens et fil de commentaires en temps réel.
- **Pointage (heures & suivi)** : saisie rapide liée aux tâches, puces `+0,5 h / +1 h / +2 h / +4 h`, tableaux de bord hebdo/mensuel/axe/catégorie et historique filtrable.
- **Vues consolidées** : KPI dynamiques, liste des livrables, pipeline publications & communications, portefeuille brevets (marge d'antériorité PI en direct), startups, matrice des risques 5×5 et journal des réunions.
- **Notifications temps réel & Push mobile (Android/iOS)** : cloche d'activité non-lue, PWA installable avec notifications navigateur, et push instantané app fermée via **ntfy** (canaux privés + **Mode discret** par défaut) ou **Bot Telegram** optionnel.
- **Aperçu démo local** : accessible via `?demo=1` avec des données **100 % fictives** stockées dans `localStorage`.

## Régénérer le fichier Seed local (jamais commité)

```bash
pip install openpyxl
python scripts/build_dashboard_data.py --excel "chemin/vers/classeur.xlsx"
```

Le bundle généré dans `seed/phd_seed_initial.json` est ignoré par `.gitignore` et s'importe en 1 clic dans l'interface authentifiée via le bouton **Importer**.

## Validation locale (confidentialité & syntaxe)

```bash
python scripts/validate_site.py
```

Vérifie l'absence de fichiers privés dans `site/` ou suivis par Git, l'absence de chaînes sensibles dans le code public, la présence des garde-fous dans `firebase/firestore.rules`, et exécute `node --check` sur tous les modules JS.
