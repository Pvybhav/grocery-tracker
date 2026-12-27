# Smart Grocery & Pantry Manager

Offline-first grocery and pantry application with an Expo mobile app, an Express/MongoDB API, and shared TypeScript/Zod contracts.

## Workspace layout

```text
apps/
  mobile/        Expo Router app, SQLite, Redux Toolkit and RTK Query
  server/        Versioned Express API and Mongoose models
packages/
  shared/        Shared types, enums, constants and Zod schemas
```

## Prerequisites

- Node.js 22 or later and npm 10 or later
- MongoDB for running the API
- Expo Go or an iOS/Android simulator for the mobile app

## Install and run

```sh
npm install
cp apps/server/.env.example apps/server/.env
cp apps/mobile/.env.example apps/mobile/.env
```

Set `MONGODB_URI` and a private, random `JWT_SECRET` in `apps/server/.env`. Set the API URL in `apps/mobile/.env` if it differs from the example. For local emulator development, use `http://10.0.2.2:4000/api/v1` on Android or `http://localhost:4000/api/v1` on iOS. Production builds must use HTTPS.

Start the API and mobile app in separate terminals:

```sh
npm run start:server
npm run start:mobile
```

Useful checks:

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

The SQLite database opens and applies versioned migrations the first time the mobile app calls `getDatabase()`. Pantry stock, shopping lists, recurring reminders, expense summaries, and sync changes are stored locally. Choose **Continue offline** on the welcome screen to use a persistent, device-only pantry without waiting for the API; household sharing and cloud sync require signing in. A first-launch tour introduces the main screens. Use **Manage items and stock up** in Pantry to search saved items or add a new item, then restock with quantity; each batch can have an optional expiry date and storage location. Items are grouped by stock level and can be edited or deleted; deleting an item removes its stock and activity while keeping any shopping-list entry text. Recent stock activity is compact and can be undone; restock undo is blocked if that batch's stock has already been used. Shopping lists can be created on demand, unchecked items can move between active lists, and list items support compact or detailed display. Shopping item unit prices are required; when marking an item purchased, the user can optionally update its saved pantry price and add a batch expiry date. Upcoming expiry reminders include a shortcut to the pantry item. Pantry expiry dates use the device date picker, and stock units are selected from a list. Crossing a low-stock threshold adds the consumed quantity to an active shopping list; marking a shopping item purchased adds its quantity to pantry stock once and refreshes Pantry when opened. Grocery spending is counted when a priced shopping item is marked purchased and refreshes when returning to the dashboard. Out-of-stock alerts require device notification permission. Sync uses an SQLite transactional outbox and MongoDB revisioned records; signed-in changes sync automatically when online, while the manual sync control appears only when local changes are pending. Concurrent edits are kept as conflicts for an explicit user choice. The Profile screen includes a persisted system/light/dark appearance setting. To sync shopping units, purchase-to-stock status, and saved pantry prices across devices, redeploy the API with the updated shared schema. The API requires MongoDB transactions (a replica set) for sync writes.

While the mobile app is foregrounded, it calls the API health endpoint immediately and then every five minutes. The timer pauses in the background and resumes with a fresh check when the app returns to the foreground.

Accounts support email/password and configured Google/Apple sign-in. Signed-in users can create households, invite members with expiring codes, and redeem invitations addressed to their account email. Production Android and iOS build profiles and release steps are described in [Build and deployment](./BuildAndDeployment.md); provider and server configuration is described in [Environment setup](./EnvironmentSetup.md).

## Documentation

- [Architecture](./Architecture.md)
- [Database schema](./DatabaseSchema.md)
- [Environment setup](./EnvironmentSetup.md)
- [Build and deployment](./BuildAndDeployment.md)
