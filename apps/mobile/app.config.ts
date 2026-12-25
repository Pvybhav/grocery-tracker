import type { ConfigContext, ExpoConfig } from 'expo/config';

const googleClientIdSuffix = '.apps.googleusercontent.com';

export default ({ config }: ConfigContext): ExpoConfig => {
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
  const iosClientIdPrefix = iosClientId?.endsWith(googleClientIdSuffix)
    ? iosClientId.slice(0, -googleClientIdSuffix.length)
    : undefined;

  if (iosClientId && !iosClientIdPrefix) {
    throw new Error(
      'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be a valid Google OAuth client ID',
    );
  }

  const plugins = [...(config.plugins ?? [])];
  if (iosClientIdPrefix) {
    plugins.push([
      'react-native-nitro-google-signin',
      {
        iosUrlScheme: `com.googleusercontent.apps.${iosClientIdPrefix}`,
      },
    ]);
  }

  return {
    ...config,
    name: config.name ?? 'Grocery Tracker',
    slug: config.slug ?? 'grocery-tracker',
    plugins,
  };
};
