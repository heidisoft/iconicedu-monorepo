import React, { useEffect, useMemo, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { Clock } from 'lucide-react-native';
import { isTimezoneInCountry, normalizeTimezone } from '@iconicedu/utils';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SearchableSelectionSheet } from '@iconicedu/ui-native/components/searchable-selection-sheet';
import type { AppColors } from '@/lib/theme';
import {
  deviceTimezone,
  timezoneIds,
  timezoneLocalTime,
  timezoneOption,
} from './timezone-options';

type Props = {
  timezone: string;
  onChange: (timezone: string) => void;
  /** Country chosen on the same screen; used to flag a time zone from elsewhere. */
  countryCode?: string;
  colors: AppColors;
};

/** Re-render twice a minute so the local time shown stays current. */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * One line on the onboarding Location step showing which time zone class times
 * will use. It starts from the phone's own time zone (no permission needed),
 * shows the current local time so parents can check it against their clock,
 * and offers a "Change" link. When the chosen country does not use that time
 * zone (for example, a parent travelling), the line is highlighted.
 */
export function TimezoneSummary({ timezone, onChange, countryCode, colors }: Props) {
  const insets = useSafeAreaInsets();
  const now = useMinuteClock();
  const [showPicker, setShowPicker] = useState(false);
  // "UTC" is not offered: the API treats it as no time zone, so saving it
  // would send the parent back to this step.
  const suggested = useMemo(() => normalizeTimezone(deviceTimezone()), []);

  const options = useMemo(() => {
    const ids = new Set(timezoneIds().filter((id) => normalizeTimezone(id)));
    if (normalizeTimezone(timezone)) ids.add(timezone);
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
  const mismatch = isTimezoneInCountry(timezone, countryCode) === false;
  const summary = current
    ? [current.label, current.detail, localTime].filter(Boolean).join(' · ')
    : 'Not set';

  function openPicker() {
    Keyboard.dismiss();
    setShowPicker(true);
  }

  return (
    <View
      testID="onboarding-timezone-summary"
      style={[
        styles.container,
        {
          backgroundColor: mismatch ? colors.warningSubtle : colors.card,
          borderColor: mismatch ? colors.warning : colors.border,
        },
      ]}
    >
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
            onChange(option.id);
            setShowPicker(false);
          }}
        />
      )}
      <View style={styles.row}>
        <Clock size={20} color={mismatch ? colors.warningForeground : colors.action} />
        <View
          style={styles.body}
          accessible
          accessibilityLabel={`Class times: ${summary}`}
        >
          <Text style={[styles.label, { color: colors.textMuted }]}>Class times</Text>
          <Text style={[styles.value, { color: colors.text }]}>{summary}</Text>
        </View>
        <Pressable
          testID="onboarding-timezone-select"
          accessibilityRole="button"
          accessibilityLabel={current ? 'Change time zone' : 'Choose time zone'}
          accessibilityState={{ expanded: showPicker }}
          onPress={openPicker}
          hitSlop={8}
        >
          <Text style={[styles.link, { color: colors.action }]}>
            {current ? 'Change' : 'Choose'}
          </Text>
        </Pressable>
      </View>
      {mismatch && current ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.note, { color: colors.warningForeground }]}
        >
          Your phone is set to {current.label} time, which isn’t used in the country
          above. Class times will show in {current.label} time unless you change it.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 8, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  body: { flex: 1, gap: 2 },
  label: { fontSize: 13, fontWeight: '500' },
  value: { fontSize: 15, fontWeight: '600' },
  link: { fontSize: 15, fontWeight: '600' },
  note: { fontSize: 13, lineHeight: 18 },
});
