import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  CalendarClock,
  CircleCheck,
  Hourglass,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react-native';
import type {
  TutorEarningLessonVM,
  TutorEarningsPeriodVM,
} from '@iconicedu/shared-types';
import {
  StatusBadge,
  TeachingButton,
  TeachingCard,
} from '@/components/teaching/teaching-ui';
import { formatMinor } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';

/** Lessons shown before "Show all". */
const SHOWN = 5;

const STATUS = {
  earned: { label: 'Earned', tone: 'done' },
  pending: { label: 'Pending', tone: 'waiting' },
  scheduled: { label: 'Scheduled', tone: 'away' },
  not_paid: { label: 'Not paid', tone: 'closed' },
} as const satisfies Record<TutorEarningLessonVM['status'], object>;

const KIND_LABELS: Record<TutorEarningLessonVM['kind'], string | null> = {
  lesson: null,
  cover_up: 'Cover-up',
  cover_up_owed: 'Cover-up owed',
  late_cancel: 'Late cancellation',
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

/** A billing date under its month, such as "Wed, Dec 2". */
const lessonDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

function LessonsCard({
  icon,
  title,
  lessons,
  money,
  showStatus = false,
  s,
}: {
  icon: LucideIcon;
  title: string;
  lessons: TutorEarningLessonVM[];
  money: (amount: number) => string;
  /** Where the title doesn't already say how each lesson stands. */
  showStatus?: boolean;
  s: BookingStyles;
}) {
  const [all, setAll] = useState(false);
  if (!lessons.length) return null;
  return (
    <TeachingCard
      icon={icon}
      title={title}
      description={`${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}`}
      s={s}
    >
      {(all ? lessons : lessons.slice(0, SHOWN)).map((lesson) => {
        const kind = KIND_LABELS[lesson.kind];
        return (
          <View key={lesson.key} style={s.historyRow}>
            <View style={s.row}>
              <Text style={[s.body, s.grow, styles.strong]}>
                {lesson.learnerName ?? 'Learner'}
              </Text>
              <Text style={[s.summaryValue, styles.strong]}>
                {money(lesson.payMinor)}
              </Text>
            </View>
            <Text style={s.muted}>
              {[
                lessonDay(lesson.date),
                lesson.subjectName,
                `${lesson.minutes} min`,
                lesson.familyPayment ? `family payment ${lesson.familyPayment}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {showStatus || kind ? (
              <View style={styles.badges}>
                {showStatus ? (
                  <StatusBadge tone={STATUS[lesson.status].tone}>
                    {STATUS[lesson.status].label}
                  </StatusBadge>
                ) : null}
                {kind ? <StatusBadge tone="closed">{kind}</StatusBadge> : null}
              </View>
            ) : null}
            {lesson.statusReason ? (
              <Text style={s.muted}>{lesson.statusReason}</Text>
            ) : null}
          </View>
        );
      })}
      {lessons.length > SHOWN ? (
        <View style={s.inline}>
          <TeachingButton
            kind="small"
            label={all ? `Show fewer: ${title}` : `Show all ${lessons.length}: ${title}`}
            text={all ? 'Show fewer' : `Show all ${lessons.length}`}
            expanded={all}
            onPress={() => setAll(!all)}
            s={s}
          />
        </View>
      ) : null}
    </TeachingCard>
  );
}

/** A month's estimated pay: what is ready, how the rest stands, then its lessons. */
export function EarningsPeriod({
  period,
  s,
}: {
  period: TutorEarningsPeriodVM;
  s: BookingStyles;
}) {
  const { colors: C } = useTheme();
  const { totals } = period;
  const money = (amount: number) => formatMinor(amount, period.currency);
  const tiles: Array<[string, number]> = [
    ['Earned', totals.earnedMinor],
    ['Pending', totals.pendingMinor],
    ['Scheduled', totals.scheduledMinor],
    ['Waiting for family payment', totals.waitingMinor],
  ];
  return (
    <>
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.stepTitle}>
          {monthLabel(period.month)}
        </Text>
        <View accessible style={[styles.payable, { backgroundColor: C.primarySubtle }]}>
          <Text style={[s.body, styles.strong, { color: C.primary }]}>Payable</Text>
          <Text style={s.amount}>{money(totals.payableMinor)}</Text>
        </View>
        <View style={styles.tiles}>
          {tiles.map(([label, amount]) => (
            <View
              accessible
              key={label}
              style={[styles.tile, { backgroundColor: C.pageBg }]}
            >
              <Text style={s.muted}>{label}</Text>
              <Text style={s.total}>{money(amount)}</Text>
            </View>
          ))}
        </View>
      </View>
      <LessonsCard
        icon={CircleCheck}
        title="Payable"
        lessons={period.payable}
        money={money}
        s={s}
      />
      <LessonsCard
        icon={Hourglass}
        title="Waiting for family payment"
        lessons={period.waitingForFamilyPayment}
        money={money}
        s={s}
      />
      <LessonsCard
        icon={CalendarClock}
        title="Pending, scheduled and not paid"
        lessons={period.other}
        money={money}
        showStatus
        s={s}
      />
      {period.adjustments.length ? (
        <TeachingCard icon={SlidersHorizontal} title="Late adjustments" s={s}>
          {period.adjustments.map((item) => (
            <View key={item.key} style={s.historyRow}>
              <View style={s.row}>
                <Text style={[s.body, s.grow, styles.strong]}>
                  {item.learnerName ?? 'Lesson'}
                </Text>
                <Text style={[s.summaryValue, styles.strong]}>
                  {money(item.deltaMinor)}
                </Text>
              </View>
              <Text style={s.muted}>For {monthLabel(item.forMonth)}</Text>
              <Text style={s.muted}>{item.reason}</Text>
            </View>
          ))}
        </TeachingCard>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  strong: { fontWeight: '600' },
  payable: { borderRadius: 16, padding: 16, gap: 2 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexGrow: 1,
    flexBasis: '45%',
    justifyContent: 'space-between',
    gap: 4,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 2 },
});
