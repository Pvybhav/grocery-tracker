import { useEffect, useState, type PropsWithChildren } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { getDatabase } from './connection';

type BootstrapState =
  | { status: 'initializing' }
  | { status: 'ready' }
  | { status: 'error'; message: string };

export function DatabaseBootstrap({ children }: PropsWithChildren) {
  const [state, setState] = useState<BootstrapState>({
    status: 'initializing',
  });

  useEffect(() => {
    let active = true;
    getDatabase()
      .then(() => {
        if (active) setState({ status: 'ready' });
      })
      .catch((error: unknown) => {
        if (active) {
          setState({
            status: 'error',
            message:
              error instanceof Error
                ? error.message
                : 'An unknown error prevented local storage from opening.',
          });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  if (state.status === 'initializing') {
    return (
      <View className="flex-1 items-center justify-center bg-[#f3f7f4] dark:bg-[#0d1714]">
        <ActivityIndicator color="#207a64" />
        <Text className="mt-3 text-sm text-slate-600 dark:text-slate-300">
          Preparing your local pantry...
        </Text>
      </View>
    );
  }

  if (state.status === 'error') {
    return (
      <View className="flex-1 justify-center bg-[#f3f7f4] px-6 dark:bg-[#0d1714]">
        <Text className="text-xl font-bold text-slate-900 dark:text-white">
          Local storage could not be opened
        </Text>
        <Text className="mt-3 text-sm leading-5 text-slate-600 dark:text-slate-300">
          {state.message}
        </Text>
      </View>
    );
  }

  return children;
}
