# Kraken Player — mobile (iOS / Android)

Version mobile de Kraken Player, inspirée de l'architecture de
[`SPlayer-for-Android`](https://github.com/SPlayer-Dev/SPlayer-for-Android) :
une **coquille Capacitor** + une **API NetEase embarquée** qui tourne **dans le téléphone**
via `nodejs-mobile`. Aucun serveur 24/7 : le téléphone est sa propre « cuisine ».

## Architecture

```
┌──────────────────────────────────────────────┐
│ App mobile (Capacitor)                       │
│                                              │
│  WebView  ──►  http://127.0.0.1:1145/api/... │
│  (UI Vue)          │                         │
│                    ▼                         │
│  Node.js embarqué (nodejs-mobile)            │
│   ├─ /api/netease/*   → @neteasecloudmusic...│
│   └─ /api/unblock/*   → Kuwo / Bodian / GD   │
└──────────────────────────────────────────────┘
```

- **UI** : le front-end Vue de Kraken (`src/`), compilé dans `mobile/dist/web`.
- **Cuisine** : `API/mobile-entry.ts` → bundle CJS dans `dist/nodejs-project/`.
- **Pont natif** : `nodejs-mobile-cordova` démarre `main.js` dans le processus de l'app.
- **iOS** : projet Xcode déjà généré dans `mobile/ios/`, intégration du plugin via SPM.

## Ce qui est prêt

- ✅ Serveur API local (`API/mobile-server.ts`) : `/api/netease/*`, `/api/unblock/*`,
  CORS `capacitor://localhost` (iOS) et `https://localhost` (Android).
- ✅ Dégrisage embarqué : Netease (GD), Kuwo, Bodian.
- ✅ Front-end routé vers l'API embarquée sur iOS/Android :
  `src/utils/request.ts`, `src/api/song.ts`, `src/utils/embeddedApi.ts`.
- ✅ Démarrage automatique de Node.js depuis la WebView (`window.nodejs.start("main.js")`).
- ✅ Build web mobile (`pnpm build:web`) + bundle Node (`pnpm build:node`).
- ✅ Projet iOS généré et plugin `nodejs-mobile-cordova` synchronisé via SPM.
- ✅ Scripts de préparation iOS (`ios:patch`, `ios:prepare`) qui adaptent le plugin
  aux chemins `public/` de Capacitor, extraient `NodeMobile.xcframework` et ajoutent
  les en-têtes Node au paquet SPM.
- ✅ Workflow GitHub Actions macOS : `.github/workflows/build-ios.yml` (IPA non signé).
- ✅ **Téléchargement hors-ligne** : depuis le menu d'une chanson → « Télécharger sur le téléphone ».
  Les fichiers sont enregistrés dans le dossier `Documents/KrakenPlayer` de l'app
  (visible dans l'app Fichiers sur iOS), et la lecture les utilise en priorité,
  même sans réseau.

## Téléchargement hors-ligne

Sur l'iPhone :

1. appui long (ou bouton « … ») sur une chanson ;
2. **Télécharger sur le téléphone** ;
3. la chanson est enregistrée dans l'app et se lit désormais **sans réseau** ;
4. **Supprimer le téléchargement** dans le même menu pour libérer l'espace.

Le téléchargement passe par l'API locale `GET /api/download?url=...` : c'est Node
qui récupère le fichier distant, ce qui évite les blocages CORS de la WebView et
les restrictions ATS pour les liens `http://`. Les fichiers restent dans le
sandbox de l'app (pas dans l'app Musique d'iOS).

> ⚠️ La qualité du téléchargement dépend de la source disponible (officielle ou
> dégrisée). Les sources externes (Kuwo/Bodian/GD) peuvent être instables selon
> les morceaux et les régions.

## Commandes utiles

Depuis la racine du dépôt :

```bash
# Installer les dépendances
pnpm install --filter kraken-player-mobile

# Construire la « cuisine » (bundle Node + vendor)
pnpm --filter kraken-player-mobile build:node

# Tester l'API en local (Windows/macOS/Linux)
pnpm --filter kraken-player-mobile start:api
# puis : http://127.0.0.1:1145/api

# Aperçu de l'UI mobile dans un navigateur (simule Capacitor iOS)
pnpm --filter kraken-player-mobile dev:web
# puis : http://127.0.0.1:4173

# Construire l'UI mobile seule
pnpm --filter kraken-player-mobile build:web

# Chaîne iOS complète (sans compiler Xcode)
pnpm --filter kraken-player-mobile build:ios
```

`build:ios` enchaîne : build web → build Node → patch du plugin →
`cap sync ios` → copie du bundle Node et des en-têtes dans le projet Xcode.

## Compiler sans Mac (GitHub Actions)

Le workflow `.github/workflows/build-ios.yml` compile sur un runner **macOS** GitHub :

1. pousser le dépôt sur GitHub (remote `kraken`) ;
2. onglet **Actions** → **Build Kraken Player iOS (unsigned IPA)** → **Run workflow** ;
3. télécharger l'artefact `KrakenPlayer-unsigned-ipa`.

L'IPA produit **n'est pas signé**. C'est normal : la signature se fait à l'installation
avec **SideStore** ou **AltStore**, depuis un PC Windows, avec ton identifiant Apple.

## Installer sur l'iPhone (sans Mac)

### Option A — SideStore / AltStore (recommandé)

1. Installer **AltServer** (Windows) ou **SideStore** + son outil de pairing.
2. Brancher l'iPhone en USB, faire confiance à l'ordinateur.
3. Dans AltStore/SideStore, se connecter avec l'identifiant Apple.
4. Glisser l'IPA `KrakenPlayer-unsigned.ipa` dans AltStore/SideStore.
5. L'app est signée et installée.

Contraintes d'un **compte Apple gratuit** :

- l'app expire au bout de **7 jours** ;
- SideStore peut la re-signer automatiquement sur l'iPhone (sans PC) ;
- 3 apps maximum, 10 App IDs par semaine.

Avec un **compte développeur payant** (99 $/an), l'app tient **1 an** et la re-signature
est plus simple.

### Option B — TrollStore (si iOS ≤ 17.0)

TrollStore permet une installation **permanente**, sans Apple ID et sans expiration,
mais uniquement sur les versions d'iOS compatibles (jusqu'à iOS 17.0).

> ❌ **Non applicable à iOS 26** : TrollStore ne fonctionne pas. Sur iOS 18/26,
> la seule voie sans Mac reste SideStore/AltStore (option A).

## Limites connues / à tester sur un vrai iPhone

- La compilation Xcode n'a pas pu être exécutée ici (Windows). Le workflow CI est prêt,
  mais le premier run devra être surveillé (erreurs Xcode/SPM possibles).
- La lecture audio en arrière-plan dépend de `UIBackgroundModes = audio` (ajouté dans
  `Info.plist`) et peut nécessiter un réglage `AVAudioSession` supplémentaire.
- Les fonctions bureau (paroles de bureau, barre des tâches, MPV, tray, fichiers locaux,
  téléchargements) sont masquées ou désactivées sur mobile.
- Le module OpenCC (conversion chinois) est remplacé par un substitut neutre dans
  `mobile/stubs/opencc.ts` : la conversion renvoie le texte d'origine.

## Fichiers importants

- `mobile/API/mobile-server.ts` — serveur HTTP embarqué et CORS.
- `mobile/API/mobile-entry.ts` — entrée Node (port 1145, host 127.0.0.1).
- `mobile/scripts/build-node-bundle.ts` — bundle esbuild + vendor NetEase.
- `mobile/scripts/patch-nodejs-mobile-ios.mjs` — patch plugin avant `cap sync`.
- `mobile/scripts/prepare-ios-embedded.mjs` — copie bundle/en-têtes après `cap sync`.
- `mobile/ios/` — projet Xcode généré.
- `.github/workflows/build-ios.yml` — build macOS + IPA non signé.
- `src/utils/embeddedApi.ts` — démarrage Node + attente de l'API côté WebView.
- `src/utils/nativeDownloads.ts` — téléchargement/stockage/suppression des fichiers.
- `mobile/API/mobile-server.ts` — route `/api/download` (relais des fichiers distants).