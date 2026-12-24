import { Redirect } from 'expo-router';
import { ActivityIndicator } from 'react-native';
import { Screen } from '../src/components/Screen';
import { useAuth } from '../src/auth/AuthProvider';

export default function IndexRoute() {
  const { user, households, householdsLoaded, isLoading } = useAuth();
  if (isLoading || (user && !householdsLoaded)) {
    return (
      <Screen>
        <ActivityIndicator accessibilityLabel="Loading account" />
      </Screen>
    );
  }
  return (
    <Redirect href={user && households.length > 0 ? '/(tabs)' : '/(auth)'} />
  );
}
