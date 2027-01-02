import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import DateTimePicker, {
  DateTimePickerAndroid,
} from '@react-native-community/datetimepicker';
import type { StaffAwayPeriodVM } from '@iconicedu/shared-types';
import { formatCalendarDay, formatCalendarDays } from '@iconicedu/utils';
import { addMyTimeAway, removeMyTimeAway } from '@/lib/api/staff-assignments';
import type { AppColors } from '@/lib/theme';
import { useTheme } from '@/providers/theme-provider';

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    box: { paddingHorizontal: 16, paddingTop: 20, gap: 8 },
    title: { fontSize: 13, fontWeight: '700', color: C.textMuted },
    hint: { fontSize: 14, color: C.textMuted },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
    },
    text: { fontSize: 16, color: C.text },
    link: { fontSize: 15, fontWeight: '600', color: C.text },
    button: {
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.inputBg,
    },
    error: { fontSize: 14, color: C.text },
  });
}

/** The day shown on this phone's calendar, not the day it is in UTC. */
export function calendarDay(date: Date) {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function DayRow({
  label,
  value,
  minimum,
  onChange,
}: {
  label: string;
  value: Date;
  minimum?: Date;
  onChange: (value: Date) => void;
}) {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const picker = {
    value,
    mode: 'date' as const,
    minimumDate: minimum,
    onChange: (event: { type: string }, date?: Date) => {
      if (event.type !== 'dismissed' && date) onChange(date);
    },
  };
  return (
    <View style={s.row}>
      <Text style={s.text}>{label}</Text>
      {Platform.OS === 'android' ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${formatCalendarDay(calendarDay(value))}`}
          hitSlop={8}
          onPress={() => DateTimePickerAndroid.open(picker)}
        >
          <Text style={s.link}>{formatCalendarDay(calendarDay(value))}</Text>
        </TouchableOpacity>
      ) : (
        <DateTimePicker {...picker} display="compact" accessibilityLabel={label} />
      )}
    </View>
  );
}

/** When the signed-in staff member is away, so others hear first (ADR-029). */
export function TimeAwaySection({
  orgId,
  periods,
  onChanged,
}: {
  orgId: string;
  periods: StaffAwayPeriodVM[];
  onChanged: (periods: StaffAwayPeriodVM[]) => void;
}) {
  const { colors } = useTheme();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [days, setDays] = useState<{ from: Date; to: Date } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (change: () => Promise<StaffAwayPeriodVM[]>) => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await change());
      setDays(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Something went wrong. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.box}>
      <Text style={s.title} accessibilityRole="header">
        Time away
      </Text>
      <Text style={s.hint}>
        You keep everything you look after. Until you are back, new questions go to the
        team, or to everyone when there is no team.
      </Text>
      {periods.map((period) => (
        <View key={period.id} style={s.row}>
          <Text style={s.text}>{formatCalendarDays(period)}</Text>
          <TouchableOpacity
            disabled={busy}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${formatCalendarDays(period)}`}
            onPress={() => void run(() => removeMyTimeAway(orgId, period.id))}
          >
            <Text style={s.link}>Remove</Text>
          </TouchableOpacity>
        </View>
      ))}
      {days ? (
        <>
          <DayRow
            label="First day away"
            value={days.from}
            onChange={(from) => setDays({ from, to: days.to < from ? from : days.to })}
          />
          <DayRow
            label="Last day away"
            value={days.to}
            minimum={days.from}
            onChange={(to) => setDays({ ...days, to })}
          />
        </>
      ) : null}
      {error ? (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <TouchableOpacity
        style={s.button}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        onPress={() => {
          if (!days) {
            const today = new Date();
            setDays({ from: today, to: today });
            return;
          }
          void run(() =>
            addMyTimeAway({
              orgId,
              from: calendarDay(days.from),
              to: calendarDay(days.to),
            }),
          );
        }}
      >
        <Text style={s.link}>{days ? 'Save time away' : 'Add time away'}</Text>
      </TouchableOpacity>
      {days ? (
        <TouchableOpacity
          style={s.button}
          disabled={busy}
          accessibilityRole="button"
          onPress={() => {
            setDays(null);
            setError(null);
          }}
        >
          <Text style={s.link}>Cancel</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
