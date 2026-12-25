import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { useAuth } from '../auth/AuthProvider';
import { LocalDatabaseError } from '../database/errors';
import { subscribeToLocalDataChanges } from './local-change-events';
import { syncHousehold } from './syncEngine';

export function SyncLifecycle() {
  const { user, token, households, isLoading, householdsLoaded } = useAuth();

  useEffect(() => {
    if (isLoading || !householdsLoaded || !user || !token) return;
    let active = true;
    let running = false;
    let runAgain = false;
    let retryDelay = 5_000;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const networkAvailable = async (): Promise<boolean> => {
      try {
        const state = await Network.getNetworkStateAsync();
        return (
          state.isConnected === true && state.isInternetReachable !== false
        );
      } catch (error) {
        console.error(
          'Unable to check network connectivity before sync',
          error,
        );
        return false;
      }
    };

    const scheduleRetry = () => {
      if (retryTimer || !active) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void synchronize();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
    };

    const synchronize = async () => {
      if (!active) return;
      if (running) {
        runAgain = true;
        return;
      }
      running = true;
      try {
        do {
          runAgain = false;
          if (!(await networkAvailable())) break;
          try {
            for (const household of households) {
              await syncHousehold(household.id, token);
            }
            retryDelay = 5_000;
          } catch (error) {
            if (active) {
              if (
                error instanceof LocalDatabaseError &&
                error.cause !== undefined
              ) {
                console.error('Local database sync cause', error.cause);
              }
              console.error('Unable to synchronize household data', error);
              scheduleRetry();
            }
            break;
          }
        } while (runAgain && active);
      } finally {
        running = false;
        if (runAgain && active) void synchronize();
      }
    };

    const networkSubscription = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        retryDelay = 5_000;
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        void synchronize();
      } else if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    });
    const localChangeSubscription = subscribeToLocalDataChanges(() => {
      void synchronize();
    });
    void synchronize();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void synchronize();
    });
    return () => {
      active = false;
      networkSubscription.remove();
      localChangeSubscription();
      subscription.remove();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [households, householdsLoaded, isLoading, token, user]);

  return null;
}
