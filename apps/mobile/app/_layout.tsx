import '../global.css';
import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Provider } from 'react-redux';
import { DatabaseBootstrap } from '../src/database/DatabaseBootstrap';
import { store } from '../src/state/store';
import { AuthProvider } from '../src/auth/AuthProvider';
import { initializeNotificationEngine } from '../src/notifications/notificationEngine';
import { NotificationLifecycle } from '../src/notifications/NotificationLifecycle';
import { SyncLifecycle } from '../src/sync/SyncLifecycle';

export default function RootLayout() {
  useEffect(() => {
    void initializeNotificationEngine().catch((error: unknown) => {
      console.error('Unable to initialize local notifications', error);
    });
  }, []);

  return (
    <DatabaseBootstrap>
      <Provider store={store}>
        <AuthProvider>
          <NotificationLifecycle />
          <SyncLifecycle />
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="(auth)" />
          </Stack>
        </AuthProvider>
      </Provider>
    </DatabaseBootstrap>
  );
}
