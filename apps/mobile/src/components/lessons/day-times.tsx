import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import {
  addDaysToDate,
  DAYS_SHOWN,
  daysOfTimes,
  getLocalDate,
  weeksOfTimes,
} from '@iconicedu/utils';
import { lessonMoment, lessonTime } from '@/lib/billing/lesson-times';
import type { AppColors } from '@/lib/theme';

type Time = { startAt: string };

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const todayIn = (timeZone: string) => {
  const now = new Date().toISOString();
  return getLocalDate(now, timeZone) ?? now.slice(0, 10);
};

/**
 * ADR-042 §7: seven days in a row; choosing one shows its times by part of the day.
 * Days with nothing free are shown but can't be chosen.
 */
export function DayTimes<T extends Time>({
  times,
  from,
  today: givenToday,
  timeZone = deviceZone(),
  disabled = false,
  onEarlier,
  onLater,
  renderTime,
  empty,
  colors,
}: {
  times: readonly T[];
  /** The first day shown, YYYY-MM-DD in the display timezone. */
  from?: string;
  /** Today, when it isn't today in `timeZone`. */
  today?: string;
  timeZone?: string;
  disabled?: boolean;
  /** Null when there is nowhere to go; leave both out for no arrows. */
  onEarlier?: (() => void) | null;
  onLater?: (() => void) | null;
  renderTime: (time: T) => React.ReactNode;
  empty?: React.ReactNode;
  colors: AppColors;
}) {
  const s = useMemo(() => makeStyles(colors), [colors]);
  const today = givenToday ?? todayIn(timeZone);
  const start = from ?? today;
  const days = daysOfTimes(times, { from: start, today, timeZone });
  const [picked, setPicked] = useState<string>();
  const open =
    days.find((day) => day.date === picked && day.items.length) ??
    days.find((day) => day.items.length);
  const paged = onEarlier !== undefined || onLater !== undefined;

  const arrow = (
    label: string,
    Icon: typeof ChevronLeft,
    go: (() => void) | null | undefined,
  ) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || !go }}
      disabled={disabled || !go}
      hitSlop={6}
      onPress={() => go?.()}
      style={[s.arrow, (disabled || !go) && s.faded]}
    >
      <Icon size={18} color={colors.text} />
    </TouchableOpacity>
  );
  const dateLabel = (date: string) =>
    new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });

  return (
    <View style={s.root}>
      {paged ? (
        <View style={s.pager}>
          {arrow('Previous 7 days', ChevronLeft, onEarlier)}
          <Text accessibilityLiveRegion="polite" style={s.range}>
            {start === today
              ? 'Next 7 days'
              : `${dateLabel(start)} – ${dateLabel(addDaysToDate(start, DAYS_SHOWN - 1))}`}
          </Text>
          {arrow('Next 7 days', ChevronRight, onLater)}
        </View>
      ) : null}
      <View style={s.strip}>
        {days.map((day) => {
          const count = day.items.length;
          const active = day.date === open?.date;
          return (
            <TouchableOpacity
              key={day.date}
              accessibilityRole="button"
              accessibilityLabel={`${day.label}, ${
                count ? `${count} ${count === 1 ? 'time' : 'times'}` : 'no times'
              }`}
              accessibilityState={{ selected: active, disabled: !count }}
              disabled={!count}
              onPress={() => setPicked(day.date)}
              style={[
                s.day,
                count > 0 && s.dayOpen,
                active && s.dayActive,
                !count && s.faded,
              ]}
            >
              <Text style={[s.weekday, active && s.onActive]} numberOfLines={1}>
                {day.date === today ? 'Today' : day.weekday}
              </Text>
              <Text style={[s.dayNumber, active && s.onActive]}>{day.dayOfMonth}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {open ? (
        <View style={s.times}>
          <Text style={s.dayTitle}>{open.label}</Text>
          {open.periods.map((group) => (
            <View key={group.period} style={s.period}>
              <Text style={s.periodLabel}>{group.label}</Text>
              <View style={s.chips}>{group.items.map(renderTime)}</View>
            </View>
          ))}
        </View>
      ) : (
        (empty ?? <Text style={s.periodLabel}>No free times in these 7 days.</Text>)
      )}
    </View>
  );
}

/** One time, wide enough to tap; `detail` is a second line such as a price. */
export function TimeChip({
  label,
  detail,
  accessibilityLabel,
  selected = false,
  disabled = false,
  onPress,
  colors,
  testID,
}: {
  label: string;
  detail?: string;
  accessibilityLabel?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  colors: AppColors;
  testID?: string;
}) {
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.time, selected && s.timeSelected, disabled && s.faded]}
    >
      <Text style={[s.timeText, selected && s.onActive]}>{label}</Text>
      {detail ? <Text style={[s.detail, selected && s.onActive]}>{detail}</Text> : null}
    </TouchableOpacity>
  );
}

/** Every open time at once, a week of days at a time: moving a lesson or adding one. */
export function LessonTimePicker({
  times,
  selected,
  onSelect,
  disabled = false,
  colors,
}: {
  times: readonly Time[];
  selected?: string;
  onSelect: (startAt: string) => void;
  disabled?: boolean;
  colors: AppColors;
}) {
  const timeZone = deviceZone();
  const today = todayIn(timeZone);
  const weeks = weeksOfTimes(times, { today, timeZone });
  const [week, setWeek] = useState(weeks.first);
  const paged = weeks.count > 1;
  return (
    <DayTimes
      times={times}
      from={addDaysToDate(today, week * DAYS_SHOWN)}
      onEarlier={paged ? (week > 0 ? () => setWeek(week - 1) : null) : undefined}
      onLater={
        paged ? (week < weeks.count - 1 ? () => setWeek(week + 1) : null) : undefined
      }
      disabled={disabled}
      colors={colors}
      renderTime={({ startAt }) => (
        <TimeChip
          key={startAt}
          label={lessonTime(startAt)}
          accessibilityLabel={lessonMoment(startAt)}
          selected={startAt === selected}
          disabled={disabled}
          onPress={() => onSelect(startAt)}
          colors={colors}
        />
      )}
    />
  );
}

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    root: { gap: 14 },
    pager: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    arrow: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: C.inputBg,
    },
    range: { fontSize: 15, fontWeight: '600', color: C.text },
    strip: { flexDirection: 'row', gap: 4 },
    day: {
      flex: 1,
      minHeight: 58,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    dayOpen: { backgroundColor: C.card, borderColor: C.border },
    dayActive: { backgroundColor: C.action, borderColor: C.action },
    weekday: { fontSize: 11, fontWeight: '600', color: C.textMuted },
    dayNumber: { fontSize: 17, fontWeight: '700', color: C.text },
    onActive: { color: C.actionForeground },
    faded: { opacity: 0.4 },
    times: { gap: 12 },
    dayTitle: { fontSize: 16, fontWeight: '700', color: C.text },
    period: { gap: 8 },
    periodLabel: { fontSize: 13, fontWeight: '600', color: C.textMuted },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    time: {
      minWidth: 92,
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      alignItems: 'center',
      justifyContent: 'center',
    },
    timeSelected: { backgroundColor: C.action, borderColor: C.action },
    timeText: { fontSize: 15, fontWeight: '600', color: C.text },
    detail: { fontSize: 12, color: C.textMuted, marginTop: 1 },
  });
}
