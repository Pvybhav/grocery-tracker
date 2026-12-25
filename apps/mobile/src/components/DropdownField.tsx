import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

interface DropdownFieldProps {
  label: string;
  value: string;
  options: readonly string[];
  onChange(value: string): void;
}

export const UNIT_OPTIONS = [
  'pcs',
  'kg',
  'g',
  'mg',
  'L',
  'mL',
  'pack',
  'box',
  'bottle',
  'bag',
  'can',
  'carton',
  'cartons',
  'dozen',
] as const;

export function DropdownField({
  label,
  value,
  options,
  onChange,
}: DropdownFieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <View className="mt-4">
      <Text className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </Text>
      <Pressable
        accessibilityLabel={`${label}: ${value}`}
        accessibilityRole="button"
        onPress={() => setVisible(true)}
        className="flex-row items-center justify-between rounded-2xl border border-slate-300 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-950"
      >
        <Text className="text-base text-slate-900 dark:text-white">
          {value}
        </Text>
        <Text className="text-slate-500 dark:text-slate-400">▾</Text>
      </Pressable>
      <Modal
        animationType="fade"
        onRequestClose={() => setVisible(false)}
        transparent
        visible={visible}
      >
        <View className="flex-1 justify-end bg-black/40">
          <Pressable
            accessibilityLabel="Close unit options"
            className="flex-1"
            onPress={() => setVisible(false)}
          />
          <View className="max-h-[70%] rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-slate-900">
            <Text className="mb-3 text-lg font-semibold text-slate-900 dark:text-white">
              Select {label.toLowerCase()}
            </Text>
            <ScrollView>
              {options.map((option) => {
                const selected = option === value;
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    key={option}
                    onPress={() => {
                      onChange(option);
                      setVisible(false);
                    }}
                    className={`mb-2 flex-row items-center justify-between rounded-xl px-4 py-3 ${
                      selected
                        ? 'bg-brand-50 dark:bg-brand-900/50'
                        : 'bg-slate-50 dark:bg-slate-800'
                    }`}
                  >
                    <Text className="text-base capitalize text-slate-900 dark:text-white">
                      {option}
                    </Text>
                    {selected ? (
                      <Text className="font-semibold text-brand-700 dark:text-brand-100">
                        Selected
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
