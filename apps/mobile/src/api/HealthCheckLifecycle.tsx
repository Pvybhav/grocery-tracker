import { useEffect } from 'react';
import { AppState } from 'react-native';
import { axiosClient } from './axios-client';

const healthCheckIntervalMs = 5 * 60 * 1000;

interface HealthResponse {
  data: {
    status: string;
  };
}

export function HealthCheckLifecycle() {
  useEffect(() => {
    let mounted = true;
    let checking = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    const checkHealth = async () => {
      if (!mounted || AppState.currentState !== 'active' || checking) return;
      checking = true;
      try {
        const response = await axiosClient.get<HealthResponse>('/health');
        if (response.data.data.status !== 'ok') {
          throw new Error('Health API returned an unhealthy status');
        }
      } catch (error) {
        console.error('Health API request failed', error);
      } finally {
        checking = false;
      }
    };

    const startChecks = () => {
      if (interval) return;
      void checkHealth();
      interval = setInterval(() => void checkHealth(), healthCheckIntervalMs);
    };

    const stopChecks = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };

    if (AppState.currentState === 'active') startChecks();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') startChecks();
      else stopChecks();
    });

    return () => {
      mounted = false;
      stopChecks();
      subscription.remove();
    };
  }, []);

  return null;
}
