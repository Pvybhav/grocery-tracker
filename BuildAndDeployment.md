# Build and deployment

## Production prerequisites

- Node.js 22+ and npm 10+
- A MongoDB replica set (MongoDB Atlas is supported)
- A deployed API with a stable HTTPS URL
- An Expo account and EAS CLI
- Store developer accounts and signing access for App Store Connect and Google Play

Sync writes use MongoDB transactions; a standalone MongoDB server is not supported. Do not expose the API without HTTPS. Store production credentials only in the hosting provider or EAS environment variables.

## Deploy the API

1. Deploy `apps/server` with `npm ci`, `npm run build`, and `npm run start --workspace=@grocery/server`.
2. Set `NODE_ENV=production`, `PORT`, `MONGODB_URI`, a random `JWT_SECRET` of at least 32 characters, and the required provider client IDs.
3. Configure the MongoDB replica set, network access rules, backups, and monitoring. Keep database credentials out of build logs.
4. Terminate TLS at a trusted load balancer or reverse proxy and route `/api/v1/*` to the server. Restrict inbound server traffic to the proxy where possible.
5. Verify `GET /api/v1/health` and exercise sign-in, household membership, sync, conflict resolution, and sign-out against a staging database before production.
6. Configure a deployment process that can roll back the server version. MongoDB sync records and events are durable; do not remove their collections during a rollback.

The API currently has no email delivery provider. Household invitations are shared as one-time codes.

## Configure EAS

The `apps/mobile/eas.json` profiles build internal development clients, preview artifacts, and production store artifacts. The Android production artifact is an Android App Bundle; the iOS production artifact is an App Store IPA.

The mobile package builds `packages/shared` during installation so its compiled entry point is available to Metro on EAS Build. Run EAS commands from `apps/mobile`, not the repository root, to use the mobile app's Expo and EAS configuration.

From `apps/mobile`:

```sh
npx eas-cli login
npx eas-cli build:configure
```

`build:configure` creates or links an Expo project. Commit the generated `extra.eas.projectId` in `app.json`; do not commit signing keys. Set `EXPO_PUBLIC_API_URL` as an EAS environment variable for the production environment, using the deployed HTTPS API URL ending in `/api/v1`.

Before the first public release:

- Confirm `ios.bundleIdentifier` and `android.package` in `app.json` are the intended permanent store identifiers.
- Increment the app version and let EAS manage remote build numbers.
- Configure Google OAuth client IDs for the production iOS and Android application identifiers, then configure the matching server allow-list.
- Enable the Apple Sign In capability for the iOS App ID and configure the server audience.
- Add the required store icons, screenshots, privacy policy, support URL, and data-safety/privacy disclosures.
- Set up App Store Connect and Google Play credentials in EAS or configure them through the respective store portals. Do not put credentials in the repository.

## Build and submit

Build both production platforms:

```sh
npx eas-cli build --platform all --profile production
```

Build a single platform when validating store credentials:

```sh
npx eas-cli build --platform ios --profile production
npx eas-cli build --platform android --profile production
```

After reviewing the build and store metadata, submit:

```sh
npx eas-cli submit --platform ios --profile production
npx eas-cli submit --platform android --profile production
```

For internal validation, use `--profile preview`; it produces an installable Android APK and an iOS simulator build. Production builds and submissions require the project's Expo account, store accounts, app identifiers, and signing credentials. Those are intentionally not included in this repository.

## Release checks

Run these checks before building:

```sh
npm run typecheck
npm test
npm run lint
npm run build
```

Then verify on physical iOS and Android devices:

- Offline inventory, list edits, restart persistence, and subsequent sync
- Conflict review from two devices
- Local notification permission, expiry reminders, recurring reminders, and sign-out cancellation
- Sign-out revocation, then rejection of the old bearer token
- Large household sync pagination and recovery after a network interruption
- Store-specific auth and purchase flows with production OAuth identifiers

The repository includes EAS configuration and deployment steps, but a signed production artifact cannot be generated until EAS, store accounts, production API, and signing credentials are configured.
