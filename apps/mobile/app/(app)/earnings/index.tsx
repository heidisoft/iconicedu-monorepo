import React, { useMemo } from 'react';
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Banknote, CalendarClock, ChevronLeft, Wallet } from 'lucide-react-native';
import { SectionIcon } from '@/components/billing/billing-parts';
import { ExperimentalBillingNotice } from '@/components/billing/experimental-billing-notice';
import { EarningsPeriod } from '@/components/earnings/earnings-period';
import { EarningsSkeleton } from '@/components/skeletons';
import { formatDay } from '@/components/teaching/teaching-format';
import {
  StatusBadge,
  TeachingCard,
  TeachingEmpty,
  TeachingStatus,
} from '@/components/teaching/teaching-ui';
import { fetchMyTutorEarnings } from '@/lib/api/tutor-earnings';
import { formatMinor } from '@/lib/billing/billing-format';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { lessonMoment } from '@/lib/billing/lesson-times';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

/**
 * TASK-031: a tutor's estimated pay for this month and next (or the month a
 * statement notice links to): totals, payable lessons apart from those waiting
 * for family payment, and cover-ups owed. Margins and family payments never show.
 */
export default function TutorEarningsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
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
        <View style={{ gap: 10, paddingHorizontal: 4, paddingBottom: 4 }}>
          <View style={[s.inline, { gap: 14 }]}>
            <SectionIcon icon={Wallet} background={colors.lime} color={colors.limeFg} />
            <Text accessibilityRole="header" style={[s.stepTitle, s.grow]}>
              Your earnings
            </Text>
          </View>
          <Text style={s.muted}>
            Estimated pay from your rate and lesson minutes. Payable lessons are ready to
            pay; lessons paid on collection wait for the family’s payment.
          </Text>
        </View>
        <ExperimentalBillingNotice audience="tutor" />
        {earnings.isPending ? <EarningsSkeleton /> : null}
        {earnings.isError ? (
          <TeachingStatus error="Could not load your earnings. Pull down to try again." />
        ) : null}
        {data?.coverUpsOwed.length ? (
          <TeachingCard icon={CalendarClock} title="Cover-ups you owe" s={s}>
            {data.coverUpsOwed.map((cover) => (
              <View key={cover.id} style={[s.historyRow, { gap: 6 }]}>
                <Text style={[s.body, { fontWeight: '600' }]}>
                  {cover.missingMinutes} minutes for {cover.learnerName ?? 'a learner'}
                </Text>
                <Text style={s.muted}>
                  From the lesson on {lessonMoment(cover.startAt)}. Due by{' '}
                  {formatDay(cover.deadline)}.
                </Text>
                {cover.overdue ? <StatusBadge tone="waiting">Overdue</StatusBadge> : null}
                {cover.scheduledFor ? (
                  <StatusBadge tone="away">
                    {`Scheduled ${lessonMoment(cover.scheduledFor)}`}
                  </StatusBadge>
                ) : null}
              </View>
            ))}
          </TeachingCard>
        ) : null}
        {data && !data.periods.length ? (
          <TeachingEmpty icon={Wallet} s={s}>
            No lessons in this period yet.
          </TeachingEmpty>
        ) : null}
        {data?.periods.map((period) => (
          <EarningsPeriod
            key={`${period.month}-${period.currency}`}
            period={period}
            s={s}
          />
        ))}
        {data?.payouts.length ? (
          <TeachingCard icon={Banknote} title="Payouts" s={s}>
            {data.payouts.map((payout) => (
              <View key={payout.id} style={s.historyRow}>
                <View style={s.row}>
                  <Text style={[s.body, s.grow, { fontWeight: '600' }]}>
                    {formatDay(payout.paidOn)}
                  </Text>
                  <Text
                    style={[
                      s.summaryValue,
                      { fontWeight: '600' },
                      payout.voided && {
                        color: colors.textMuted,
                        textDecorationLine: 'line-through',
                      },
                    ]}
                  >
                    {formatMinor(payout.amountMinor, payout.currency)}
                  </Text>
                </View>
                {payout.reference ? (
                  <Text style={s.muted}>{payout.reference}</Text>
                ) : null}
                {payout.voided ? (
                  // Recorded in error: it was not paid, or a corrected one replaces it.
                  <StatusBadge tone="closed">Cancelled</StatusBadge>
                ) : null}
              </View>
            ))}
          </TeachingCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}
