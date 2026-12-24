import { Text, View } from 'react-native';

interface SectionHeadingProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  className?: string;
}

export function SectionHeading({
  eyebrow,
  title,
  subtitle,
  className = '',
}: SectionHeadingProps) {
  return (
    <View className={className}>
      <Text className="text-xs font-bold tracking-[2px] text-brand-600 dark:text-brand-100">
        {eyebrow}
      </Text>
      <Text className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
        {title}
      </Text>
      {subtitle ? (
        <Text className="mt-2 text-base leading-6 text-slate-600 dark:text-slate-300">
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}
