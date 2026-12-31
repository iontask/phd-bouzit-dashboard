# Activation Firebase — Google SSO & Cloud Firestore (5 min)

Ce guide permet d'activer l'accès **100 % privé** (lecture et écriture réservées exclusivement à `t.med.amine@gmail.com` et `bouzitousmane@gmail.com`).

## 1. Créer le projet Firebase gratuit (plan Spark)
1. Ouvrez https://console.firebase.google.com/ et cliquez sur **Ajouter un projet**.
2. Nommez-le par exemple `phd-agile-dashboard` (Google Analytics est facultatif).

## 2. Activer Google SSO
1. Menu **Authentication → Premiers pas → Sign-in method**.
2. Activez **Google**, choisissez l'e-mail d'assistance et cliquez sur **Enregistrer**.
3. Allez dans **Authentication → Paramètres → Domaines autorisés → Ajouter un domaine** et ajoutez :
   ```text
   iontask.github.io
   ```

## 3. Créer Cloud Firestore et sécuriser les règles
1. Menu **Firestore Database → Créer une base de données**.
2. Choisissez **europe-west1** (ou la région la plus proche) et **Mode production**.
3. Ouvrez l'onglet **Règles (Rules)**, remplacez tout le contenu par celui de [`firebase/firestore.rules`](firebase/firestore.rules), puis cliquez sur **Publier**.

> Les règles Firestore refusent **toute lecture et toute écriture** si `email_verified != true` ou si l'adresse Google n'est pas exactement `t.med.amine@gmail.com` ou `bouzitousmane@gmail.com`.

## 4. Copier la configuration Web dans le dépôt
1. **Paramètres du projet (icône engrenage) → Vos applications → `</>` (Web)**.
2. Enregistrez l'application (ex. `phd-web`) — pas besoin de Firebase Hosting.
3. Copiez les 6 champs de `firebaseConfig` dans [`site/firebase-config.js`](site/firebase-config.js) (`FIREBASE_CONFIG`).
4. Commitez et poussez `site/firebase-config.js` sur `main` : GitHub Actions redéploie automatiquement https://iontask.github.io/phd-bouzit-dashboard/ en ~30 secondes.

*(La clé `apiKey` Firebase Web est conçue pour être publique : c'est `firebase/firestore.rules` + Google SSO qui assurent la sécurité côté serveur.)*

## 4bis. Sécurité de la clé `apiKey` (alerte GitHub Secret Scanning)

GitHub peut lever une alerte « Google API Key » sur `site/firebase-config.js`.
**Ce n'est pas une fuite de secret au sens classique** : une clé Web Firebase est
un identifiant client public par conception (elle identifie le projet, elle ne
confère aucun droit d'accès). La sécurité réelle repose sur :

1. les **règles Firestore** ([firebase/firestore.rules](firebase/firestore.rules)) qui n'autorisent
   que les 2 e-mails vérifiés (lecture + écriture) ;
2. les **domaines autorisés** d'Authentication (seul `iontask.github.io` peut initier Google SSO) ;
3. la **restriction de la clé** dans Google Cloud (recommandé, à faire une fois) :
   - Console : <https://console.cloud.google.com/apis/credentials?project=phd-agile-dashboard>
   - Ouvrir la clé « Browser key (auto created by Firebase) » →
     **Restrictions d'application → Références HTTP** → ajouter :
     `https://iontask.github.io/*` (et `http://localhost:*` pour les tests locaux) ;
   - **Restrictions d'API** : limiter aux API Firebase utilisées
     (Identity Toolkit API, Firebase Installations API, Cloud Firestore API).
4. *(Optionnel, renforcé)* **Firebase App Check** (reCAPTCHA v3) sur Auth + Firestore.

**Résolution de l'alerte GitHub** (bouton *Resolve* sur la page de l'alerte) :
- après restriction de la clé : choisir **« Won't fix »** ou **« Used in tests »**
  en précisant *« Firebase Web API key, public by design, restricted to
  https://iontask.github.io/* + Firestore rules limited to 2 authorized e-mails »* ;
- si vous préférez une rotation complète : créer une **nouvelle** clé restreinte
  dans Cloud Console, mettre à jour `site/firebase-config.js`, puis **supprimer
  l'ancienne clé** et résoudre l'alerte comme **« Revoked »**.

> Après une rotation, attention : GitHub peut bloquer le push contenant la
> nouvelle clé (push protection). Le contournement se fait via le lien fourni
> par GitHub (bypass réservé aux administrateurs du dépôt) ou en résolvant
> l'alerte correspondante.

## 5. Importer vos données initiales (1 clic)
1. Ouvrez https://iontask.github.io/phd-bouzit-dashboard/.
2. Cliquez sur **Se connecter avec Google** et connectez-vous avec `t.med.amine@gmail.com` (ou `bouzitousmane@gmail.com`).
3. Dans la bannière **Importer Seed JSON**, sélectionnez votre fichier local `seed/phd_seed_initial.json` (généré en local par `scripts/build_dashboard_data.py`, jamais envoyé sur GitHub).
4. Les **95 tâches**, **14 publications**, **10 communications**, **5 brevets**, **6 startups**, **13 risques** et **2 réunions** sont alors enregistrés dans Firestore et synchronisés en temps réel entre vous et la doctorante.

## 6. Notifications mobile (Android & iOS, 100 % gratuit)

Le tableau de bord intègre 3 couches de notifications (accessibles via l'icône **cloche** en haut à droite) :
1. **Fil d'activité temps réel** (`activity_log` dans Firestore) avec compteur de non-lus et redirection directe vers la tâche modifiée.
2. **Notifications navigateur / PWA** : installez l'application sur l'écran d'accueil mobile, puis cliquez sur **Activer les alertes navigateur**.
3. **Push mobile même app fermée via `ntfy`** (ou Bot Telegram optionnel) :
   - Ouvrez **Cloche → Push Mobile**.
   - Cliquez sur **Générer canaux privés** puis sur **Enregistrer les réglages**.
   - Installez l'app gratuite **ntfy** (Google Play / App Store), touchez **+** et abonnez-vous à votre canal privé (`phd-enc-...` pour l'encadrant, `phd-doc-...` pour la doctorante).
   - Cliquez sur **Tester sur mon téléphone** pour vérifier la réception instantanée.
   - Le **Mode discret** est activé par défaut : seul le rôle, l'action et l'identifiant (ex. `L04`) transitent par le relais push, sans aucun titre sensible.

