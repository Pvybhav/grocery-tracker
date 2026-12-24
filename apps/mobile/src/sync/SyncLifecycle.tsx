import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { provisionLocalHousehold } from '../database/inventory';
import { LocalDatabaseError } from '../database/errors';
import { syncHousehold } from './syncEngine';

export function SyncLifecycle() {
  const { user, token, households, isLoading, householdsLoaded } = useAuth();

  useEffect(() => {
    if (isLoading || !householdsLoaded || !user || !token) return;
    let active = true;
    const synchronize = async () => {
      try {
        for (const household of households) {
          await provisionLocalHousehold(user, household);
          await syncHousehold(household.id, token);
        }
      } catch (error) {
        if (active) {
          if (
            error instanceof LocalDatabaseError &&
            error.cause !== undefined
          ) {
            console.error('Local database sync cause', error.cause);
          }
          console.error('Unable to synchronize household data', error);
        }
      }
    };
    void synchronize();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void synchronize();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [households, householdsLoaded, isLoading, token, user]);

  return null;
}
