import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const tourStorageKey = 'grocery-tracker-app-tour-completed';

const tourSteps = [
  {
    title: 'Welcome to Grocery Tracker',
    description:
      'Keep pantry stock, shopping lists, expiry reminders, and grocery spending together.',
  },
  {
    title: 'Home at a glance',
    description:
      'See low-stock items, groceries expiring soon, and your monthly spending on the Home tab.',
  },
  {
    title: 'Track your pantry',
    description:
      'Add pantry items, record stock as you use or restock it, and set low-stock thresholds. Each stock batch can have an optional expiry date.',
  },
  {
    title: 'Plan and record shopping',
    description:
      'Add items with an optional unit price. Enter a price when marking an item purchased; its quantity is added to Pantry. You can also add an optional expiry date and choose whether to update the saved pantry price.',
  },
  {
    title: 'Reminders and preferences',
    description:
      'Enable device notifications in Updates for expiry and restock reminders. Profile contains appearance, household invitations, and sync options.',
  },
];

export function AppTour() {
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const step = tourSteps[stepIndex];

  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(tourStorageKey)
      .then((completed) => {
        if (active) setVisible(completed !== 'true');
      })
      .catch((loadError: unknown) => {
        console.error('Unable to load app tour preference', loadError);
        if (active) {
          setVisible(true);
          setError(
            'The app tour preference could not be loaded. You can still continue through the tour.',
          );
        }
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const finishTour = async () => {
    try {
      await SecureStore.setItemAsync(tourStorageKey, 'true');
      setVisible(false);
      setError(null);
    } catch (saveError: unknown) {
      console.error('Unable to save app tour preference', saveError);
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Unable to save the app tour preference.',
      );
    }
  };

  if (!step) return null;

  return (
    <Modal
      animationType="fade"
      onRequestClose={() => void finishTour()}
      transparent={false}
      visible={ready && visible}
    >
      <View className="flex-1 bg-[#f3f7f4] px-5 pb-8 pt-14 dark:bg-[#0d1714]">
        <View className="mx-auto w-full max-w-2xl flex-1">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-semibold text-brand-700 dark:text-brand-200">
              APP TOUR
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void finishTour()}
              className="rounded-xl px-3 py-2"
            >
              <Text className="font-semibold text-slate-600 dark:text-slate-300">
                Skip
              </Text>
            </Pressable>
          </View>
          <ScrollView
            className="mt-4 flex-1"
            contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}
            keyboardShouldPersistTaps="handled"
          >
            <View className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <Text className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                STEP {stepIndex + 1} OF {tourSteps.length}
              </Text>
              <Text className="mt-4 text-3xl font-bold text-slate-900 dark:text-white">
                {step.title}
              </Text>
              <Text className="mt-4 text-base leading-7 text-slate-600 dark:text-slate-300">
                {step.description}
              </Text>
              {error ? (
                <Text
                  accessibilityRole="alert"
                  className="mt-4 text-sm leading-5 text-red-600"
                >
                  {error}
                </Text>
              ) : null}
            </View>
          </ScrollView>
          <View className="mt-5 flex-row gap-3">
            {stepIndex > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setStepIndex((current) => current - 1)}
                className="flex-1 items-center rounded-2xl border border-slate-300 px-5 py-4 dark:border-slate-700"
              >
                <Text className="font-semibold text-slate-700 dark:text-slate-200">
                  Back
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (stepIndex < tourSteps.length - 1) {
                  setStepIndex((current) => current + 1);
                } else {
                  void finishTour();
                }
              }}
              className="flex-1 items-center rounded-2xl bg-brand-600 px-5 py-4"
            >
              <Text className="font-semibold text-white">
                {stepIndex < tourSteps.length - 1 ? 'Next' : 'Get started'}
              </Text>
            </Pressable>
          </View>
          {error ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setVisible(false)}
              className="mt-3 items-center py-2"
            >
              <Text className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Continue without saving
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
