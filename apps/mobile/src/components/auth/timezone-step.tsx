import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { Clock } from 'lucide-react-native';
import { getTimezoneLocationHint } from '@iconicedu/utils';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SearchableSelectionSheet } from '@iconicedu/ui-native/components/searchable-selection-sheet';
import type { AppColors } from '@/lib/theme';
import {
  deviceTimezone,
  timezoneIds,
  timezoneLocalTime,
  timezoneOption,
} from './timezone-options';

type DetectedLocation = {
  city: string;
  region: string;
  postalCode: string;
  countryCode: string;
};
type Props = {
  timezone: string;
  setTimezone: (value: string) => void;
  /** Fallback address hint when `onTimezoneSelected` is not provided. */
  onLocationDetected?: (location: DetectedLocation) => void;
  onTimezoneSelected?: (timezone: string) => void;
  colors: AppColors;
};

/** Re-render once a minute so the "it's 3:42 PM there now" line stays true. */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Confirms the time zone instead of asking for it. The device already knows its
 * time zone, so we show it with the current local time for the parent to check
 * against their own clock, and keep a small "Change" link for the rare mismatch.
 * No location permission is requested here.
 */
export function TimezoneStep({
  timezone,
  setTimezone,
  onLocationDetected,
  onTimezoneSelected,
  colors,
}: Props) {
  const insets = useSafeAreaInsets();
  const now = useMinuteClock();
  const [showPicker, setShowPicker] = useState(false);
  const suggested = useMemo(() => deviceTimezone(), []);

  const options = useMemo(() => {
    const ids = new Set(timezoneIds());
    if (timezone) ids.add(timezone);
    if (suggested) ids.add(suggested);
    return [...ids]
      .map((id) => {
        const option = timezoneOption(id, now);
        const time = timezoneLocalTime(id, now);
        return {
          ...option,
          subtitle: id === suggested ? `Suggested · ${option.subtitle}` : option.subtitle,
          detail: [option.detail, time].filter(Boolean).join(' · '),
        };
      })
      .sort(
        (a, b) =>
          Number(b.id === suggested) - Number(a.id === suggested) ||
          a.label.localeCompare(b.label) ||
          a.id.localeCompare(b.id),
      );
  }, [timezone, suggested, now]);

  const current = timezone ? timezoneOption(timezone, now) : null;
  const localTime = timezone ? timezoneLocalTime(timezone, now) : '';
  const matchesDevice = !!timezone && timezone === suggested;

  function openPicker() {
    Keyboard.dismiss();
    setShowPicker(true);
  }

  return (
    <View style={styles.container}>
      {showPicker && (
        <SearchableSelectionSheet
          visible
          options={options}
          selectedId={timezone}
          preserveOrder
          colors={colors}
          bottomInset={insets.bottom}
          title="Choose time zone"
          searchPlaceholder="Search city or time zone"
          closeLabel="Close time zone picker"
          emptyMessage="No time zones found. Try a nearby city or region."
          onClose={() => setShowPicker(false)}
          onSelect={(option) => {
            setTimezone(option.id);
            if (onTimezoneSelected) onTimezoneSelected(option.id);
            else {
              const hint = getTimezoneLocationHint(option.id);
              if (hint) onLocationDetected?.({ ...hint, region: '', postalCode: '' });
            }
            setShowPicker(false);
          }}
        />
      )}

      {current ? (
        <View
          testID="onboarding-timezone-summary"
          accessible
          accessibilityLabel={`Time zone: ${current.label}. ${
            localTime ? `It's ${localTime} there now.` : ''
          }`}
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={[styles.icon, { backgroundColor: colors.actionSubtle }]}>
            <Clock size={22} color={colors.action} />
          </View>
          <View style={styles.cardBody}>
            <Text style={[styles.city, { color: colors.text }]}>{current.label}</Text>
            <Text style={[styles.detail, { color: colors.textMuted }]}>
              {[current.subtitle, current.detail].filter(Boolean).join(' · ')}
            </Text>
            {!!localTime && (
              <Text style={[styles.time, { color: colors.text }]}>
                It’s {localTime} there now
              </Text>
            )}
          </View>
        </View>
      ) : null}

      <Text style={[styles.hint, { color: colors.textMuted }]}>
        {!current
          ? 'Choose your city, or a nearby city in the same time zone.'
          : matchesDevice
            ? 'We matched this to your phone’s clock. Session times will show in this time zone.'
            : 'Session times will show in this time zone.'}
      </Text>

      <Pressable
        testID="onboarding-timezone-select"
        accessibilityRole="button"
        accessibilityLabel={current ? 'Change time zone' : 'Choose time zone'}
        accessibilityState={{ expanded: showPicker }}
        onPress={openPicker}
        hitSlop={8}
        style={current ? styles.link : [styles.choose, { borderColor: colors.border }]}
      >
        <Text style={[styles.linkLabel, { color: colors.action }]}>
          {current ? 'Not right? Change time zone' : 'Choose time zone'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 14,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { flex: 1, gap: 3 },
  city: { fontSize: 20, fontWeight: '700' },
  detail: { fontSize: 14 },
  time: { fontSize: 15, fontWeight: '500', marginTop: 4 },
  hint: { fontSize: 14, lineHeight: 20 },
  link: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 12 },
  choose: {
    borderWidth: 1,
    borderRadius: 16,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkLabel: { fontSize: 16, fontWeight: '600' },
});
