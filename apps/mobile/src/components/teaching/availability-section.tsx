import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarClock } from 'lucide-react-native';
import {
  DAY_KEYS,
  type DayAvailability,
  type DayKey,
  type TutorBusyKind,
  type TutorCalendarVM,
} from '@iconicedu/shared-types';
import { AvailabilitySkeleton } from '@/components/skeletons';
import { fetchTutorCalendar, saveTutorAvailability } from '@/lib/api/tutor-booking';
import { addWeeks } from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage, formatRangeInZone } from './teaching-format';
import {
  ActionStatus,
  StatusBadge,
  TeachingButton,
  TeachingCard,
  TeachingEmpty,
  TeachingStatus,
  useTeachingAction,
  WeekSwitcher,
} from './teaching-ui';

const BUSY = {
  lesson: { short: 'Class', label: 'Class', tone: 'done' },
  hold: { short: 'Held', label: 'Held for a family', tone: 'waiting' },
  away: { short: 'Away', label: 'Away', tone: 'away' },
  closure: { short: 'Closed', label: 'Academy closed', tone: 'closed' },
} as const satisfies Record<TutorBusyKind, object>;

const DAY_NAMES: Record<DayKey, string> = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

const HALVES = [
  { label: 'Morning', from: 0 },
  { label: 'Afternoon and evening', from: 12 },
] as const;

const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const hoursText = (count: number) => `${count} ${count === 1 ? 'hour' : 'hours'}`;
const shortDay = (date: string, days = 0) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toLocaleDateString(
    undefined,
    { month: 'short', day: 'numeric', timeZone: 'UTC' },
  );

const sameHours = (one: DayAvailability, other: DayAvailability) =>
  DAY_KEYS.every((day) => (one[day] ?? []).join() === (other[day] ?? []).join());

/** TASK-037: weekly availability with the week's classes, holds and away time marked busy. */
export function AvailabilitySection({ orgId, s }: { orgId: string; s: BookingStyles }) {
  const { colors: C } = useTheme();
  const queryClient = useQueryClient();
  const [weekStart, setWeekStart] = useState<string>();
  const [day, setDay] = useState<DayKey>('Mon');
  /** Hours changed but not saved; looking at another week keeps them. */
  const [draft, setDraft] = useState<DayAvailability>();
  const action = useTeachingAction();
  const calendar = useQuery({
    queryKey: ['tutor-calendar', orgId, weekStart ?? 'current'],
    queryFn: () => fetchTutorCalendar(orgId, weekStart),
  });
  // The last week that loaded stays up while the next one does, or if it can't.
  const [last, setLast] = useState<TutorCalendarVM>();
  useEffect(() => {
    if (calendar.data) setLast(calendar.data);
  }, [calendar.data]);
  const data = calendar.data ?? last;
  const loadError = calendar.error
    ? errorMessage(calendar.error, 'Could not load your calendar.')
    : null;

  if (!data) {
    return loadError ? <TeachingStatus error={loadError} /> : <AvailabilitySkeleton />;
  }

  const hours = draft ?? data.availability;
  const dirty = !!draft && !sameHours(draft, data.availability);
  const chosen = hours[day] ?? [];
  const busyByHour = new Map(
    data.busyHours
      .filter((cell) => cell.day === day)
      .map((cell) => [cell.hour, cell.kinds]),
  );
  const toggle = (hour: number) => {
    action.clear();
    setDraft({
      ...hours,
      [day]: chosen.includes(hour)
        ? chosen.filter((item) => item !== hour)
        : [...chosen, hour].sort((a, b) => a - b),
    });
  };
  const goTo = (weeks: number) => {
    const next = addWeeks(data.weekStart, weeks);
    // The week that failed to load is still the one asked for.
    if (next === weekStart) void calendar.refetch();
    else setWeekStart(next);
  };
  const save = () =>
    void action.run(
      'hours',
      async () => {
        const { availability } = await saveTutorAvailability(orgId, hours);
        const withSaved = (week?: TutorCalendarVM) => week && { ...week, availability };
        setLast(withSaved);
        queryClient.setQueriesData<TutorCalendarVM>(
          { queryKey: ['tutor-calendar', orgId] },
          withSaved,
        );
        setDraft(undefined);
        await queryClient.invalidateQueries({ queryKey: ['tutor-calendar', orgId] });
        return 'Availability saved.';
      },
      'Could not save your availability.',
    );

  return (
    <>
      <TeachingCard
        icon={CalendarClock}
        title="Hours families can book"
        description={`The same every week. Times are in ${data.timezone}.`}
        s={s}
      >
        <View
          accessibilityRole="tablist"
          style={[styles.days, { backgroundColor: C.pageBg }]}
        >
          {DAY_KEYS.map((key) => {
            const on = key === day;
            const count = hours[key]?.length ?? 0;
            const busy = data.busyHours.some((cell) => cell.day === key);
            return (
              <TouchableOpacity
                key={key}
                accessibilityRole="tab"
                accessibilityLabel={`${DAY_NAMES[key]}, ${count ? hoursText(count) : 'off'}${
                  busy ? ', has busy time' : ''
                }`}
                accessibilityState={{ selected: on }}
                onPress={() => setDay(key)}
                style={[styles.day, on && { backgroundColor: C.action }]}
              >
                <Text
                  style={[styles.dayName, { color: on ? C.actionForeground : C.text }]}
                >
                  {key}
                </Text>
                <Text
                  style={[
                    styles.dayHours,
                    { color: on ? C.actionForeground : count ? C.primary : C.textMuted },
                  ]}
                >
                  {count ? `${count}h` : 'Off'}
                </Text>
                <View style={[styles.dot, busy && { backgroundColor: C.warning }]} />
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={s.row}>
          <Text style={s.title}>{DAY_NAMES[day]}</Text>
          <Text style={s.muted}>
            {chosen.length ? hoursText(chosen.length) : 'Not available'}
          </Text>
        </View>
        {HALVES.map(({ label, from }) => (
          <View key={label} style={{ gap: 8 }}>
            <Text style={s.muted}>{label}</Text>
            <View style={styles.hours}>
              {Array.from({ length: 12 }, (_, index) => {
                const hour = from + index;
                const on = chosen.includes(hour);
                const kinds = busyByHour.get(hour)?.map((kind) => BUSY[kind].short);
                const busyText = kinds?.join(', ');
                return (
                  <TouchableOpacity
                    key={hour}
                    accessibilityRole="button"
                    accessibilityLabel={
                      busyText ? `${clock(hour)} (busy: ${busyText})` : clock(hour)
                    }
                    accessibilityState={{ selected: on }}
                    onPress={() => toggle(hour)}
                    style={[
                      styles.hour,
                      { borderColor: C.border },
                      on && { borderColor: C.primary, backgroundColor: C.primarySubtle },
                      kinds && { borderColor: C.warning },
                    ]}
                  >
                    <Text
                      style={[styles.hourText, { color: on ? C.primary : C.textMuted }]}
                    >
                      {clock(hour)}
                    </Text>
                    {busyText ? (
                      <Text numberOfLines={1} style={[styles.busy, { color: C.warning }]}>
                        {busyText}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ))}
        <ActionStatus action={action} from="hours" />
        <TeachingButton
          label="Save availability"
          disabled={action.busy || !dirty}
          onPress={save}
          s={s}
        />
        {dirty ? (
          <View style={s.row}>
            <Text style={[s.muted, s.grow]}>You have hours that aren’t saved yet.</Text>
            <TeachingButton
              kind="small"
              label="Discard"
              disabled={action.busy}
              onPress={() => {
                action.clear();
                setDraft(undefined);
              }}
              s={s}
            />
          </View>
        ) : null}
      </TeachingCard>

      <TeachingCard
        icon={CalendarCheck}
        title="Busy this week"
        description="A class, a family’s hold, your away time or an academy closure."
        s={s}
      >
        <WeekSwitcher
          label={`${shortDay(data.weekStart)} to ${shortDay(data.weekStart, 6)}`}
          disabled={calendar.isFetching}
          onEarlier={() => goTo(-1)}
          onLater={() => goTo(1)}
          s={s}
        />
        <TeachingStatus error={loadError} />
        {data.busy.length ? (
          data.busy.map((period, index) => (
            // Two classes can share a time, so the time alone is not unique.
            <View key={`${period.kind}-${period.startAt}-${index}`} style={s.historyRow}>
              <StatusBadge tone={BUSY[period.kind].tone}>
                {BUSY[period.kind].label}
              </StatusBadge>
              {period.title ? (
                <Text style={[s.body, { fontWeight: '600' }]}>{period.title}</Text>
              ) : null}
              <Text style={s.muted}>
                {formatRangeInZone(period.startAt, period.endAt, data.timezone)}
              </Text>
            </View>
          ))
        ) : (
          <TeachingEmpty icon={CalendarCheck} s={s}>
            Nothing booked this week.
          </TeachingEmpty>
        )}
      </TeachingCard>
    </>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: 'row', borderRadius: 16, padding: 4 },
  day: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    borderRadius: 12,
    paddingTop: 9,
    paddingBottom: 6,
  },
  dayName: { fontSize: 13, fontWeight: '700' },
  dayHours: { fontSize: 12, fontWeight: '500' },
  dot: { width: 5, height: 5, borderRadius: 3 },
  hours: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hour: {
    flexGrow: 1,
    flexBasis: '22%',
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 4,
  },
  hourText: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  busy: { fontSize: 11, fontWeight: '600' },
});
