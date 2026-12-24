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

The SQLite database opens and applies versioned migrations the first time the mobile app calls `getDatabase()`. Pantry stock, shopping lists, recurring reminders, expense summaries, and sync changes are stored locally. Sync uses an SQLite transactional outbox and MongoDB revisioned records; concurrent edits are kept as conflicts for an explicit user choice. The API requires MongoDB transactions (a replica set) for sync writes.

Accounts support email/password and configured Google/Apple sign-in. Signed-in users can create households, invite members with expiring codes, and redeem invitations addressed to their account email. Production Android and iOS build profiles and release steps are described in [Build and deployment](./BuildAndDeployment.md); provider and server configuration is described in [Environment setup](./EnvironmentSetup.md).

## Documentation

- [Architecture](./Architecture.md)
- [Database schema](./DatabaseSchema.md)
- [Environment setup](./EnvironmentSetup.md)
- [Build and deployment](./BuildAndDeployment.md)
