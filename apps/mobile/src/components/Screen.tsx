import type { PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';

export function Screen({ children }: PropsWithChildren) {
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1"
    >
      <ScrollView
        className="flex-1 bg-[#f3f7f4] dark:bg-[#0d1714]"
        contentContainerClassName="mx-auto w-full max-w-2xl px-5 pb-10 pt-14"
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        scrollEnabled
      >
        <View className="w-full">{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
