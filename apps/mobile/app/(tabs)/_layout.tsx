import { Tabs } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { Redirect } from 'expo-router';
import { useAuth } from '../../src/auth/AuthProvider';

export default function TabLayout() {
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { user, households, isLoading, householdsLoaded } = useAuth();

  if (isLoading || (user && !householdsLoaded)) return null;
  if (!user || households.length === 0) return <Redirect href="/(auth)" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#5b8c46',
        tabBarInactiveTintColor: isDark ? '#a3afa2' : '#647064',
        tabBarStyle: {
          backgroundColor: isDark ? '#111812' : '#ffffff',
          borderTopColor: isDark ? '#29352b' : '#e5e9e1',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarLabel: 'Home' }}
      />
      <Tabs.Screen
        name="inventory"
        options={{ title: 'Inventory', tabBarLabel: 'Pantry' }}
      />
      <Tabs.Screen
        name="shopping"
        options={{ title: 'Shopping', tabBarLabel: 'Shopping' }}
      />
      <Tabs.Screen
        name="notifications"
        options={{ title: 'Updates', tabBarLabel: 'Updates' }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarLabel: 'Profile' }}
      />
    </Tabs>
  );
}
