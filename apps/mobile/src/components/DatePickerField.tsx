import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';

interface DatePickerFieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
}

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function DatePickerField({
  label,
  value,
  onChange,
}: DatePickerFieldProps) {
  const [visible, setVisible] = useState(false);
  const selectedDate = value ? parseDate(value) : null;

  const handleChange = (event: DateTimePickerEvent, date?: Date) => {
    if (Platform.OS !== 'ios' || event.type !== 'set') setVisible(false);
    if (event.type === 'set' && date) {
      onChange(localDateString(date));
      setVisible(false);
    }
  };

  return (
    <View className="mt-4">
      <Text className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </Text>
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityLabel={
            selectedDate
              ? `${label}: ${selectedDate.toLocaleDateString()}`
              : `Choose ${label.toLowerCase()}`
          }
          accessibilityRole="button"
          onPress={() => setVisible(true)}
          className="flex-1 flex-row items-center justify-between rounded-2xl border border-slate-300 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-950"
        >
          <Text
            className={`text-base ${
              selectedDate
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {selectedDate
              ? selectedDate.toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })
              : 'Choose a date'}
          </Text>
          <Text className="text-brand-700 dark:text-brand-100">Calendar</Text>
        </Pressable>
        {selectedDate ? (
          <Pressable
            accessibilityLabel={`Clear ${label.toLowerCase()}`}
            accessibilityRole="button"
            onPress={() => onChange('')}
            className="rounded-xl border border-slate-300 px-3 py-3 dark:border-slate-700"
          >
            <Text className="text-sm font-medium text-slate-600 dark:text-slate-300">
              Clear
            </Text>
          </Pressable>
        ) : null}
      </View>
      {visible ? (
        <DateTimePicker
          display={Platform.OS === 'ios' ? 'compact' : 'default'}
          mode="date"
          onChange={handleChange}
          value={selectedDate ?? new Date()}
        />
      ) : null}
    </View>
  );
}
