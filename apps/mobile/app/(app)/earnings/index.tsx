import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react-native';
import type {
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
} from '@iconicedu/shared-types';
import { fetchMyTutorEarnings } from '@/lib/api/tutor-earnings';
import { formatMinor } from '@/lib/billing/billing-format';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

const STATUS_LABELS: Record<TutorEarningLessonVM['status'], string> = {
  earned: 'Earned',
  pending: 'Pending',
  scheduled: 'Scheduled',
  not_paid: 'Not paid',
};

const KIND_LABELS: Record<TutorEarningLessonVM['kind'], string> = {
  lesson: '',
  cover_up: ' · Cover-up',
  cover_up_owed: ' · Cover-up owed',
  late_cancel: ' · Late cancellation',
};

export function monthLabel(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return date.toLocaleDateString('en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

type Styles = ReturnType<typeof makeBillingStyles>;

function LessonRows({
  title,
  lessons,
  currency,
  showsFamilyPrice,
  s,
}: {
  title: string;
  lessons: TutorEarningLessonVM[];
  currency: string;
  showsFamilyPrice: boolean;
  s: Styles;
}) {
  if (!lessons.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.title}>{title}</Text>
      {lessons.map((lesson) => (
        <View key={lesson.key} style={{ paddingVertical: 6 }}>
          <View style={s.row}>
            <Text style={[s.body, { flex: 1 }]}>
              {lesson.date} · {lesson.learnerName ?? 'Learner'}
              {KIND_LABELS[lesson.kind]}
            </Text>
            <Text style={s.body}>{formatMinor(lesson.payMinor, currency)}</Text>
          </View>
          <Text style={s.muted}>
            {[
              lesson.subjectName,
              `${lesson.minutes} min`,
              STATUS_LABELS[lesson.status],
              lesson.familyPayment ? `family payment ${lesson.familyPayment}` : null,
              showsFamilyPrice && lesson.familyPriceMinor !== null
                ? `family price ${formatMinor(lesson.familyPriceMinor, currency)}`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {lesson.statusReason ? (
            <Text style={s.muted}>{lesson.statusReason}</Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function Period({
  period,
  showsFamilyPrice,
  s,
}: {
  period: TutorEarningsPeriodVM;
  showsFamilyPrice: boolean;
  s: Styles;
}) {
  const money = (amount: number) => formatMinor(amount, period.currency);
  const totals: Array<[string, number]> = [
    ['Earned', period.totals.earnedMinor],
    ['Pending', period.totals.pendingMinor],
    ['Scheduled', period.totals.scheduledMinor],
    ['Payable', period.totals.payableMinor],
    ['Waiting for family payment', period.totals.waitingMinor],
  ];
  return (
    <>
      <Text style={s.sectionLabel} accessibilityRole="header">
        {monthLabel(period.month)}
      </Text>
      <View style={s.card}>
        {totals.map(([label, amount]) => (
          <View key={label} style={s.row}>
            <Text style={[s.muted, { flex: 1 }]}>{label}</Text>
            <Text style={s.body}>{money(amount)}</Text>
          </View>
        ))}
      </View>
      <LessonRows
        title="Payable"
        lessons={period.payable}
        currency={period.currency}
        showsFamilyPrice={showsFamilyPrice}
        s={s}
      />
      <LessonRows
        title="Waiting for family payment"
        lessons={period.waitingForFamilyPayment}
        currency={period.currency}
        showsFamilyPrice={showsFamilyPrice}
        s={s}
      />
      <LessonRows
        title="Pending, scheduled and not paid"
        lessons={period.other}
        currency={period.currency}
        showsFamilyPrice={showsFamilyPrice}
        s={s}
      />
      {period.adjustments.length > 0 && (
        <View style={s.card}>
          <Text style={s.title}>Late adjustments</Text>
          {period.adjustments.map((item) => (
            <Text key={item.key} style={s.body}>
              {item.learnerName ?? 'Lesson'} (for {monthLabel(item.forMonth)}):{' '}
              {money(item.deltaMinor)} — {item.reason}
            </Text>
          ))}
        </View>
      )}
    </>
  );
}

/**
 * TASK-031: a tutor's estimated pay for this month and next (or the month a
 * statement notice links to): totals, payable lessons apart from those waiting
 * for family payment, and cover-ups owed. Margins and family payments never show.
 */
export default function TutorEarningsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeBillingStyles(colors), [colors]);
  const { account } = useFamilyView();
  const orgId = (account?.org_id as string | undefined) ?? '';
  const params = useLocalSearchParams<{ month?: string }>();
  const month = typeof params.month === 'string' ? params.month : undefined;
  const earnings = useQuery({
    queryKey: ['tutor-earnings', orgId, month ?? 'current'],
    enabled: Boolean(orgId),
    queryFn: () => fetchMyTutorEarnings(orgId, month),
  });
  const data = earnings.data;

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.nav}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.navBack}
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>Earnings</Text>
      </View>
      <ScrollView
        contentContainerStyle={s.scroll}
        refreshControl={
          <RefreshControl
            refreshing={earnings.isRefetching}
            onRefresh={() => void earnings.refetch()}
          />
        }
      >
        {earnings.isPending && (
          <ActivityIndicator accessibilityLabel="Loading earnings" />
        )}
        {earnings.isError && (
          <Text style={s.error} accessibilityRole="alert">
            Could not load your earnings.
          </Text>
        )}
        {data && data.coverUpsOwed.length > 0 && (
          <View style={s.card}>
            <Text style={s.title}>Cover-ups you owe</Text>
            {data.coverUpsOwed.map((cover) => (
              <Text key={cover.id} style={s.body}>
                {cover.missingMinutes} minutes for {cover.learnerName ?? 'a learner'} —
                due by {cover.deadline}
                {cover.overdue ? ' (overdue)' : ''}
              </Text>
            ))}
          </View>
        )}
        {data && data.periods.length === 0 && (
          <View style={s.card}>
            <Text style={s.body}>No lessons in this period yet.</Text>
          </View>
        )}
        {data?.periods.map((period) => (
          <Period
            key={`${period.month}-${period.currency}`}
            period={period}
            showsFamilyPrice={data.showsFamilyPrice}
            s={s}
          />
        ))}
        {data && data.payouts.length > 0 && (
          <View style={s.card}>
            <Text style={s.title}>Payouts</Text>
            {data.payouts.map((payout) => (
              <Text key={payout.id} style={s.body}>
                {payout.paidOn}: {formatMinor(payout.amountMinor, payout.currency)}
                {payout.reference ? ` (${payout.reference})` : ''}
              </Text>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
