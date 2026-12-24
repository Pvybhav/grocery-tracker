# Architecture

## Boundaries

- `packages/shared` owns API contracts, domain interfaces, enums, constants, and input validation schemas. Both clients import these instead of maintaining duplicate wire types.
- `apps/mobile/app` contains Expo Router route composition and feature screens. Reusable UI lives in `apps/mobile/src/components`.
- `apps/mobile/src/state` owns the Redux store. `src/api` centralizes Axios transport and RTK Query setup. `src/sync` coordinates offline sync and app lifecycle.
- `apps/mobile/src/database` owns SQLite connection lifecycle, versioned migrations, transaction/error helpers, UUID creation, and repository contracts. UI components must not issue SQL or access the database connection.
- `apps/server/src` separates application setup, validated environment, logging, database connection, Mongoose models, middleware, and versioned routes.

## Mobile data flow

Local SQLite is the source of truth for mobile data. Features call repository functions; repository implementations own SQL and transactions. RTK Query remains the API boundary for ordinary remote operations, while `src/sync` coordinates the dedicated sync API.

SQLite migrations are ordered and recorded through `PRAGMA user_version`. Each migration runs once inside a transaction. Foreign-key enforcement and write-ahead logging are enabled at database initialization.

The mobile inventory repository stores household-scoped grocery items, separate stock batches, and a transaction history in SQLite. Restocking and consuming stock are atomic; batch consumption cannot reduce quantity below zero. Inventory screens provision the signed-in household into the local database before accessing inventory.

Shopping lists, checked purchase prices, stock thresholds, dashboard insights, and expense reports are stored and calculated locally. Expense totals include checked list items with a unit price.

Expiry reminders are scheduled as local device notifications from each batch's expiration date and its grocery item's reminder settings. Per-item recurring restock reminders use repeating device notifications. Schedule ledgers let the app replace or cancel native schedules when stock or settings change. Notification permission is requested from the reminders screen, not at app launch.

SQLite triggers write grocery items, batches, stock transactions, shopping lists, list items, and reminder settings to `outbox` in the same transaction as the local write. The sync service coalesces pending edits per entity, sends optimistic base revisions, applies remote changes with outbox triggers suppressed, and stores a per-household event cursor. Concurrent versions are persisted for user resolution.

## API behavior

The API is mounted beneath `/api/v1`. Environment values are parsed once with Zod. The server connects to MongoDB before listening and exits with a logged startup error if configuration or database connection fails. Request validation, authentication, role authorization, request logging, not-found handling, and centralized error handling are reusable middleware.

The Mongoose API supports email/password accounts, Google and Apple identity tokens, HS256 bearer sessions, household creation, and email-bound household invitations. Provider ID tokens are verified against the provider's public keys and configured audience. Passwords are stored as salted scrypt hashes. Invitation tokens are random, hashed at rest, expire after seven days, and can only be redeemed by the invited email account. Invitation delivery is a shareable code; no mail service is configured.

Every authenticated API request also checks a server-side session and active account. The sync API stores revisioned household records and an ordered change log in MongoDB. Push, conflict recording, and change-log writes use MongoDB transactions. Stale base revisions preserve both payloads; a household member can select the local or synced version.

## Quality boundaries

TypeScript strict mode is enabled across packages. Keep IO behind repositories or API clients, inject database interfaces into testable operations, and keep shared validation independent of platform code.

MongoDB synchronization requires a replica set. See [Build and deployment](./BuildAndDeployment.md) before deploying.
