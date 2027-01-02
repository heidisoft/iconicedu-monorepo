import React, { useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import DateTimePicker, {
  DateTimePickerAndroid,
} from '@react-native-community/datetimepicker';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  type LucideIcon,
} from 'lucide-react-native';
import { calendarDay } from '@/components/home/time-away-section';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { errorMessage, formatDay } from './teaching-format';

/** A titled card: every block on a Teaching page sits in one. */
export function TeachingCard({
  icon: Icon,
  title,
  description,
  children,
  s,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children: React.ReactNode;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  return (
    <View style={s.card}>
      <View style={{ gap: 4 }}>
        <View style={[s.inline, { gap: 8 }]}>
          <Icon size={18} color={colors.primary} />
          <Text accessibilityRole="header" style={[s.title, s.grow, { fontSize: 17 }]}>
            {title}
          </Text>
        </View>
        {description ? <Text style={s.muted}>{description}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** Nothing to show yet: an icon and a line or two on what would appear. */
export function TeachingEmpty({
  icon: Icon,
  children,
  s,
}: {
  icon: LucideIcon;
  children: string;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.empty, { borderColor: colors.border }]}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.inkSubtle }]}>
        <Icon size={20} color={colors.textMuted} />
      </View>
      <Text style={[s.muted, { textAlign: 'center' }]}>{children}</Text>
    </View>
  );
}

/** Runs one action at a time and keeps how it went, for the card that asked. */
export function useTeachingAction() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    from: string;
    notice?: string;
    error?: string;
  }>();
  return {
    busy,
    result,
    clear: () => setResult(undefined),
    fail: (from: string, error: string) => setResult({ from, error }),
    /** `work` returns what to say when it is done, if anything. */
    run: async (from: string, work: () => Promise<string | void>, fallback: string) => {
      setBusy(true);
      setResult(undefined);
      try {
        const notice = await work();
        if (notice) setResult({ from, notice });
      } catch (error) {
        setResult({ from, error: errorMessage(error, fallback) });
      } finally {
        setBusy(false);
      }
    },
  };
}
export type TeachingAction = ReturnType<typeof useTeachingAction>;

/** How the last action went, shown in the card it came from. */
export function TeachingStatus({
  error,
  notice,
}: {
  error?: string | null;
  notice?: string | null;
}) {
  const { colors } = useTheme();
  const line = (
    Icon: LucideIcon,
    text: string,
    color: string,
    backgroundColor: string,
    alert: boolean,
  ) => (
    <View
      accessibilityRole={alert ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.status, { backgroundColor }]}
    >
      <Icon size={18} color={color} />
      <Text style={[styles.statusText, { color }]}>{text}</Text>
    </View>
  );
  if (error) return line(CircleAlert, error, colors.red, colors.inkSubtle, true);
  if (notice)
    return line(CircleCheck, notice, colors.success, colors.successSubtle, false);
  return null;
}

/** `TeachingStatus` for one card of a page. */
export function ActionStatus({ action, from }: { action: TeachingAction; from: string }) {
  if (action.result?.from !== from) return null;
  return <TeachingStatus error={action.result.error} notice={action.result.notice} />;
}

/** Where a proposal, an offer or terms stand. */
export function StatusBadge({
  tone,
  children,
}: {
  tone: 'waiting' | 'done' | 'closed' | 'away';
  children: string;
}) {
  const { colors: C } = useTheme();
  const [backgroundColor, color] = {
    waiting: [C.warningSubtle, C.warning],
    done: [C.successSubtle, C.success],
    closed: [C.inkSubtle, C.textMuted],
    away: [C.periwinkle, C.periwinkleFg],
  }[tone];
  return (
    <View style={[styles.badge, { backgroundColor }]}>
      <Text style={[styles.badgeText, { color }]}>{children}</Text>
    </View>
  );
}

export function TeachingButton({
  label,
  text = label,
  kind = 'primary',
  disabled = false,
  expanded,
  onPress,
  s,
}: {
  label: string;
  /** The words shown, when screen readers need more. */
  text?: string;
  kind?: 'primary' | 'small';
  disabled?: boolean;
  expanded?: boolean;
  onPress: () => void;
  s: BookingStyles;
}) {
  const small = kind === 'small';
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      disabled={disabled}
      hitSlop={small ? 4 : undefined}
      onPress={onPress}
      style={[small ? s.small : s.button, disabled && s.disabled]}
    >
      <Text style={small ? s.smallText : s.buttonText}>{text}</Text>
    </TouchableOpacity>
  );
}

/** A field's name and what it is for, above it. */
export function Labelled({
  label,
  help,
  children,
  s,
}: {
  label: string;
  help?: string;
  children: React.ReactNode;
  s: BookingStyles;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={[s.body, { fontWeight: '600' }]}>{label}</Text>
      {children}
      {help ? <Text style={s.muted}>{help}</Text> : null}
    </View>
  );
}

/** One of several answers as a round button; `many` lets more than one be chosen. */
export function TeachingPill({
  label,
  text = label,
  on,
  many = false,
  disabled = false,
  onPress,
  s,
}: {
  label: string;
  /** The words shown, when screen readers need more. */
  text?: string;
  on: boolean;
  many?: boolean;
  disabled?: boolean;
  onPress: () => void;
  s: BookingStyles;
}) {
  return (
    <TouchableOpacity
      accessibilityRole={many ? 'checkbox' : 'radio'}
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.pill, on && s.pillSelected, disabled && s.disabled]}
    >
      <Text style={[s.pillText, on && s.pillTextSelected]}>{text}</Text>
    </TouchableOpacity>
  );
}

/** The week shown, with the ones either side a tap away. */
export function WeekSwitcher({
  label,
  disabled = false,
  onEarlier,
  onLater,
  s,
}: {
  label: string;
  disabled?: boolean;
  /** Null at the first week. */
  onEarlier: (() => void) | null;
  onLater: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const arrow = (name: string, Icon: LucideIcon, go: (() => void) | null) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: disabled || !go }}
      disabled={disabled || !go}
      hitSlop={4}
      onPress={go ?? undefined}
      style={[
        styles.arrow,
        { borderColor: colors.border },
        (disabled || !go) && s.disabled,
      ]}
    >
      <Icon size={20} color={colors.text} />
    </TouchableOpacity>
  );
  return (
    <View style={s.row}>
      {arrow('Previous week', ChevronLeft, onEarlier)}
      <Text style={[s.body, styles.week]}>{label}</Text>
      {arrow('Next week', ChevronRight, onLater)}
    </View>
  );
}

const two = (value: number) => String(value).padStart(2, '0');

/** A date (YYYY-MM-DD) or time (HH:MM) chosen with the phone's own picker. */
export function MomentField({
  label,
  mode,
  value,
  minimum,
  onChange,
  s,
}: {
  label: string;
  mode: 'date' | 'time';
  value: string;
  /** The first date that can be chosen. */
  minimum?: string;
  onChange: (value: string) => void;
  s: BookingStyles;
}) {
  const { isDark } = useTheme();
  const asDate = (text: string) =>
    new Date(mode === 'date' ? `${text}T12:00:00` : `2000-01-01T${text}:00`);
  const picker = {
    value: asDate(value),
    mode,
    minimumDate: minimum ? new Date(`${minimum}T00:00:00`) : undefined,
    onChange: (event: { type: string }, next?: Date) => {
      if (event.type === 'dismissed' || !next) return;
      onChange(
        mode === 'date'
          ? calendarDay(next)
          : `${two(next.getHours())}:${two(next.getMinutes())}`,
      );
    },
  };
  const shown = mode === 'date' ? formatDay(value) : value;
  return (
    <View style={[s.row, { minHeight: 44 }]}>
      <Text style={s.body}>{label}</Text>
      {Platform.OS === 'android' ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${shown}`}
          hitSlop={4}
          onPress={() => DateTimePickerAndroid.open(picker)}
          style={s.small}
        >
          <Text style={s.smallText}>{shown}</Text>
        </TouchableOpacity>
      ) : (
        <DateTimePicker
          {...picker}
          display="compact"
          themeVariant={isDark ? 'dark' : 'light'}
          accessibilityLabel={label}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: {
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingHorizontal: 20,
    paddingVertical: 24,
  },
  emptyIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: { flexDirection: 'row', gap: 10, borderRadius: 14, padding: 14 },
  statusText: { flex: 1, fontSize: 14, lineHeight: 19 },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { fontSize: 13, fontWeight: '600' },
  arrow: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  week: { flex: 1, textAlign: 'center', fontWeight: '600' },
});
