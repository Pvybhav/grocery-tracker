# Environment setup

## Server

Copy `apps/server/.env.example` to `apps/server/.env` and configure:

- `NODE_ENV`: `development`, `test`, or `production`
- `PORT`: API listener port (default 4000)
- `MONGODB_URI`: MongoDB connection string
- `JWT_SECRET`: private secret of at least 32 characters used to verify HS256 bearer tokens
- `LOG_LEVEL`: Pino level
- `GOOGLE_CLIENT_ID`: Google OAuth client ID(s), comma-separated when using separate web/iOS/Android clients
- `APPLE_CLIENT_ID`: Apple Sign in audience, usually the iOS bundle ID

Never commit `.env` files or production secrets. The API validates configuration at startup and will not listen if configuration or MongoDB connectivity is invalid.

The sync API uses MongoDB transactions. `MONGODB_URI` must connect to a replica set; MongoDB Atlas deployments satisfy this requirement by default.

## Mobile

Copy `apps/mobile/.env.example` to `apps/mobile/.env` and set `EXPO_PUBLIC_API_URL`. Expo only exposes variables prefixed with `EXPO_PUBLIC_`; do not place secrets in mobile environment variables. Use `localhost` for an iOS simulator, `10.0.2.2` for the standard Android emulator, or a reachable LAN address for a physical device.

For Google sign-in, set the matching `EXPO_PUBLIC_GOOGLE_*_CLIENT_ID` values in the mobile environment and configure `GOOGLE_CLIENT_ID` on the server with the accepted client ID(s). Android sign-in uses the Web client ID with Credential Manager; the Android OAuth client must also match the app package name and signing certificate SHA-1 in Google Cloud. Apple sign-in requires the Apple capability enabled for the app identifier and `APPLE_CLIENT_ID` set on the server. Provider tokens are verified by the API; no provider secret belongs in the mobile app.

For EAS cloud builds, add `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` to the Expo project's `preview` environment variables (and `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` when building the iOS preview). The ignored local `.env` file is not uploaded to EAS. These OAuth client IDs are public identifiers, not secrets. The Android sign-in button is only shown when the Web client ID is present in the app bundle. The mobile preview build profile explicitly uses the EAS `preview` environment.

Google sign-in uses a native module and is not available in Expo Go; install a rebuilt EAS preview or development build after changing the client IDs or native configuration. The app config includes the sign-in config plugin for Android builds even when no iOS client ID is configured.

Household invitations are created by an owner or admin and expire after seven days. The app creates a one-time invitation code to share with the invited person. The recipient signs in with the invited email address and redeems the code in the app. Email delivery is not configured in this project.

Expiry reminders use Expo local notifications. Rebuild the native iOS/Android app after adding or changing the `expo-notifications` config plugin. The app requests notification permission only when the user enables reminders.

For production builds, configure `EXPO_PUBLIC_API_URL` as the HTTPS origin and API base path of the deployed server. Do not use the emulator HTTP URLs in store builds.

## Native identifiers

The initial Android application ID and iOS bundle identifier are both `com.grocerytracker.app`. Change these in `apps/mobile/app.json` before publishing under a different application identity.
