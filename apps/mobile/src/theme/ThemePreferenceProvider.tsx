import * as SecureStore from 'expo-secure-store';
import { useColorScheme } from 'nativewind';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';

interface ThemePreferenceContextValue {
  mode: ThemePreference;
  loadError: string | null;
  setMode(mode: ThemePreference): Promise<void>;
}

const preferenceKey = 'grocery-tracker-theme-preference';
const ThemePreferenceContext =
  createContext<ThemePreferenceContextValue | null>(null);

export function ThemePreferenceProvider({ children }: PropsWithChildren) {
  const { setColorScheme } = useColorScheme();
  const [mode, setModeState] = useState<ThemePreference>('system');
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(preferenceKey)
      .then((savedMode) => {
        if (
          !active ||
          (savedMode !== 'system' &&
            savedMode !== 'light' &&
            savedMode !== 'dark')
        ) {
          return;
        }
        setModeState(savedMode);
        setColorScheme(savedMode);
      })
      .catch((error: unknown) => {
        console.error('Unable to load theme preference', error);
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Unable to load the saved appearance preference.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [setColorScheme]);

  const setMode = useCallback(
    async (nextMode: ThemePreference) => {
      await SecureStore.setItemAsync(preferenceKey, nextMode);
      setColorScheme(nextMode);
      setModeState(nextMode);
      setLoadError(null);
    },
    [setColorScheme],
  );

  const value = useMemo(
    () => ({ mode, loadError, setMode }),
    [loadError, mode, setMode],
  );

  return (
    <ThemePreferenceContext.Provider value={value}>
      {children}
    </ThemePreferenceContext.Provider>
  );
}

export function useThemePreference(): ThemePreferenceContextValue {
  const context = useContext(ThemePreferenceContext);
  if (!context) {
    throw new Error(
      'useThemePreference must be used within ThemePreferenceProvider',
    );
  }
  return context;
}
