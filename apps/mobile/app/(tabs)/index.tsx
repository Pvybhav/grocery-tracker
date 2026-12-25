import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import {
  getDashboardInsights,
  getExpenseReport,
  type DashboardInsights,
  type ExpenseReport,
} from '../../src/database/reports';

function formatAmount(value: number): string {
  return Number(value.toFixed(2)).toLocaleString();
}

function currentMonthRange(now: Date): { from: string; to: string } {
  return {
    from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
    to: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString(),
  };
}

export default function DashboardScreen() {
  const { user, households } = useAuth();
  const household = households[0];
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [report, setReport] = useState<ExpenseReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedDashboard = useRef(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      async function loadDashboard() {
        if (!user || !household) {
          setLoading(false);
          return;
        }
        if (!hasLoadedDashboard.current) setLoading(true);
        setError(null);
        try {
          const range = currentMonthRange(new Date());
          const [currentInsights, currentReport] = await Promise.all([
            getDashboardInsights(household.id),
            getExpenseReport(household.id, range.from, range.to),
          ]);
          if (active) {
            setInsights(currentInsights);
            setReport(currentReport);
            hasLoadedDashboard.current = true;
          }
        } catch (loadError) {
          if (active) {
            setError(
              loadError instanceof Error
                ? loadError.message
                : 'Unable to load your grocery overview.',
            );
          }
        } finally {
          if (active) setLoading(false);
        }
      }
      void loadDashboard();
      return () => {
        active = false;
      };
    }, [household, user]),
  );

  return (
    <Screen>
      <SectionHeading
        eyebrow={household?.name.toUpperCase() ?? 'YOUR HOME'}
        title={`Hello${user?.displayName ? `, ${user.displayName}` : ''}`}
        subtitle="Your pantry, shopping, and spending at a glance."
      />

      {error ? (
        <Text accessibilityRole="alert" className="mt-4 text-sm text-red-600">
          {error}
        </Text>
      ) : null}
      {loading ? (
        <ActivityIndicator className="mt-8" color="#207a64" />
      ) : insights ? (
        <>
          <Card className="mt-6 bg-brand-700">
            <Text className="text-sm font-medium text-white/80">
              PANTRY SNAPSHOT
            </Text>
            <Text className="mt-2 text-3xl font-bold text-white">
              {insights.inventoryItemCount} tracked{' '}
              {insights.inventoryItemCount === 1 ? 'item' : 'items'}
            </Text>
            <View className="mt-5 flex-row gap-3">
              <View className="flex-1 rounded-2xl bg-white/15 p-4">
                <Text className="text-xs font-medium text-white/80">
                  LOW STOCK
                </Text>
                <Text className="mt-1 text-2xl font-bold text-white">
                  {insights.lowStockItems.length}
                </Text>
              </View>
              <View className="flex-1 rounded-2xl bg-white/15 p-4">
                <Text className="text-xs font-medium text-white/80">
                  EXPIRING SOON
                </Text>
                <Text className="mt-1 text-2xl font-bold text-white">
                  {insights.expiringSoonItems.length}
                </Text>
              </View>
            </View>
            <View className="mt-3 flex-row items-center justify-between rounded-2xl bg-white/15 p-4">
              <Text className="text-xs font-medium text-white/80">
                SPENDING THIS MONTH
              </Text>
              <Text className="text-xl font-bold tabular-nums text-white">
                {formatAmount(report?.total ?? insights.currentMonthSpend)}
              </Text>
            </View>
          </Card>

          <SectionHeading
            className="mt-8"
            eyebrow="SMART INSIGHTS"
            title="What needs attention"
          />
          <Card className="mt-4">
            {insights.lowStockItems.length > 0 ? (
              insights.lowStockItems.map((item, index) => (
                <View
                  key={item.id}
                  className={`py-3 ${
                    index > 0
                      ? 'border-t border-slate-100 dark:border-slate-800'
                      : ''
                  }`}
                >
                  <Text className="font-semibold text-amber-800 dark:text-amber-300">
                    Restock {item.name}
                  </Text>
                  <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {item.quantity} {item.unit} left; alert threshold is{' '}
                    {item.threshold} {item.unit}.
                  </Text>
                </View>
              ))
            ) : (
              <Text className="py-2 text-sm text-slate-600 dark:text-slate-300">
                Stock levels are healthy. Set a low-stock threshold from Pantry
                to get replenishment alerts.
              </Text>
            )}
            {insights.expiringSoonItems.map((item) => (
              <View
                key={`expiry-${item.id}`}
                className="border-t border-slate-100 py-3 dark:border-slate-800"
              >
                <Text className="font-semibold text-slate-900 dark:text-white">
                  Use {item.name} soon
                </Text>
                <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  A batch expires {item.expiresAt?.slice(0, 10)}.
                </Text>
              </View>
            ))}
            {insights.frequentlyPurchasedItem ? (
              <View className="border-t border-slate-100 py-3 dark:border-slate-800">
                <Text className="font-semibold text-slate-900 dark:text-white">
                  Frequently purchased
                </Text>
                <Text className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {insights.frequentlyPurchasedItem.name} leads this month at{' '}
                  {insights.frequentlyPurchasedItem.quantity} units checked off.
                </Text>
              </View>
            ) : null}
          </Card>

          <SectionHeading
            className="mt-8"
            eyebrow="THIS MONTH"
            title="Expense report"
            subtitle="Purchases marked complete in Shopping with a unit price are included."
          />
          <Card className="mt-4">
            <Text className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Purchased this month
            </Text>
            <Text className="mt-1 text-3xl font-bold text-slate-900 dark:text-white">
              {formatAmount(report?.total ?? insights.currentMonthSpend)}
            </Text>
            {report?.byCategory.length ? (
              <View className="mt-4 border-t border-slate-100 pt-2 dark:border-slate-800">
                {report.byCategory.map((category) => (
                  <View
                    key={category.category}
                    className="flex-row justify-between gap-3 py-2"
                  >
                    <Text className="text-sm text-slate-600 dark:text-slate-300">
                      {category.category}
                    </Text>
                    <Text className="text-sm font-semibold text-slate-900 dark:text-white">
                      {formatAmount(category.amount)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                Add a unit price in Shopping, then mark the item purchased.
                Using pantry stock does not add another expense.
              </Text>
            )}
          </Card>
        </>
      ) : (
        <Card className="mt-6">
          <Text className="text-base font-semibold text-slate-900 dark:text-white">
            Your kitchen is ready
          </Text>
          <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
            Add pantry items or create a shopping list to see your household
            insights here.
          </Text>
        </Card>
      )}
    </Screen>
  );
}
