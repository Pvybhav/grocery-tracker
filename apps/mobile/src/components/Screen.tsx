import type { PropsWithChildren } from 'react';
import { ScrollView, View } from 'react-native';

export function Screen({ children }: PropsWithChildren) {
  return (
    <ScrollView
      className="flex-1 bg-[#f3f7f4] dark:bg-[#0d1714]"
      contentContainerClassName="mx-auto w-full max-w-2xl px-5 pb-10 pt-14"
    >
      <View>{children}</View>
    </ScrollView>
  );
}
