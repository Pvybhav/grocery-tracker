import '../global.css';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'nativewind';
import { Provider } from 'react-redux';
import { DatabaseBootstrap } from '../src/database/DatabaseBootstrap';
import { store } from '../src/state/store';
import { AuthProvider } from '../src/auth/AuthProvider';
import { initializeNotificationEngine } from '../src/notifications/notificationEngine';
import { NotificationLifecycle } from '../src/notifications/NotificationLifecycle';
import { SyncLifecycle } from '../src/sync/SyncLifecycle';
import { ThemePreferenceProvider } from '../src/theme/ThemePreferenceProvider';
import { HealthCheckLifecycle } from '../src/api/HealthCheckLifecycle';
import { AppTour } from '../src/components/AppTour';
import { StartupSplash } from '../src/components/StartupSplash';

void SplashScreen.preventAutoHideAsync().catch((error: unknown) => {
  console.error('Unable to hold the native splash screen', error);
});

export default function RootLayout() {
  const { colorScheme } = useColorScheme();
  const [isLaidOut, setIsLaidOut] = useState(false);
  const [showStartupSplash, setShowStartupSplash] = useState(false);

  useEffect(() => {
    void initializeNotificationEngine().catch((error: unknown) => {
      console.error('Unable to initialize local notifications', error);
    });
  }, []);

  const handleLayout = useCallback(() => {
    if (isLaidOut) return;
    void SplashScreen.hideAsync()
      .catch((error: unknown) => {
        console.error('Unable to hide the native splash screen', error);
      })
      .finally(() => {
        setIsLaidOut(true);
        setShowStartupSplash(true);
      });
  }, [isLaidOut]);

  const finishStartupSplash = useCallback(() => {
    setShowStartupSplash(false);
  }, []);

  return (
    <ThemePreferenceProvider>
      <DatabaseBootstrap>
        <Provider store={store}>
          <AuthProvider>
            <View onLayout={handleLayout} style={{ flex: 1 }}>
              <HealthCheckLifecycle />
              <NotificationLifecycle />
              <SyncLifecycle />
              <StatusBar
                style={
                  showStartupSplash || colorScheme === 'dark' ? 'light' : 'dark'
                }
              />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="pantry-items" />
              </Stack>
              {showStartupSplash ? (
                <StartupSplash onFinish={finishStartupSplash} />
              ) : null}
              {isLaidOut && !showStartupSplash ? <AppTour /> : null}
            </View>
          </AuthProvider>
        </Provider>
      </DatabaseBootstrap>
    </ThemePreferenceProvider>
  );
}
