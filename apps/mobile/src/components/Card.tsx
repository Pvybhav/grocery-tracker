import type { PropsWithChildren } from 'react';
import Animated, { FadeInDown } from 'react-native-reanimated';

interface CardProps extends PropsWithChildren {
  className?: string;
}

export function Card({ children, className = '' }: CardProps) {
  return (
    <Animated.View
      entering={FadeInDown.duration(360)}
      className={`rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 ${className}`}
      style={{
        shadowColor: '#143f37',
        shadowOpacity: 0.06,
        shadowRadius: 16,
        elevation: 2,
      }}
    >
      {children}
    </Animated.View>
  );
}
