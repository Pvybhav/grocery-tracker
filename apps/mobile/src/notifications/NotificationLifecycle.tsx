import { useEffect } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { provisionLocalHousehold } from '../database/inventory';
import {
  cancelAllExpiryNotifications,
  synchronizeExpiryNotifications,
  synchronizeRecurringNotifications,
} from './notificationEngine';

export function NotificationLifecycle() {
  const { user, households, isLoading } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    let active = true;
    async function synchronize() {
      try {
        if (!user || households.length === 0) {
          await cancelAllExpiryNotifications();
          return;
        }
        for (const household of households) {
          await provisionLocalHousehold(user, household);
          await synchronizeExpiryNotifications(household.id);
          await synchronizeRecurringNotifications(household.id);
        }
      } catch (error) {
        if (active) {
          console.error('Unable to synchronize expiry reminders', error);
        }
      }
    }
    void synchronize();
    return () => {
      active = false;
    };
  }, [households, isLoading, user]);

  return null;
}
