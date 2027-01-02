import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { ChevronDown, ChevronUp, type LucideIcon } from 'lucide-react-native';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';

/** What it comes to, line by line, with the total last. */
export function Summary({
  rows,
  totalLabel,
  total,
  note,
  dimmed = false,
  s,
}: {
  rows: ReadonlyArray<readonly [label: string, value: string]>;
  totalLabel: string;
  total: string;
  note?: string | null;
  dimmed?: boolean;
  s: BookingStyles;
}) {
  return (
    <View style={[{ gap: 10 }, dimmed && s.disabled]}>
      {rows.map(([label, value]) => (
        <Figure key={label} label={label} value={value} s={s} />
      ))}
      {rows.length ? <View style={s.divider} /> : null}
      <View style={s.row}>
        <Text style={s.total}>{totalLabel}</Text>
        <Text style={s.total}>{total}</Text>
      </View>
      {note ? <Text style={s.muted}>{note}</Text> : null}
    </View>
  );
}

export function Figure({
  label,
  value,
  s,
}: {
  label: string;
  value: string;
  s: BookingStyles;
}) {
  return (
    <View style={s.row}>
      <Text style={s.summaryLabel}>{label}</Text>
      <Text style={s.summaryValue}>{value}</Text>
    </View>
  );
}

export function Bullets({
  lines,
  s,
}: {
  lines: ReadonlyArray<string | null>;
  s: BookingStyles;
}) {
  return (
    <View style={{ gap: 6 }}>
      {lines.map((line) =>
        line ? (
          <View key={line} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={s.muted}>•</Text>
            <Text style={[s.muted, s.grow]}>{line}</Text>
          </View>
        ) : null,
      )}
    </View>
  );
}

/** Detail that is there when asked for; `icon` gives it the look of a section. */
export function Disclosure({
  title,
  icon: Icon,
  children,
  s,
}: {
  title: string;
  icon?: LucideIcon;
  children: React.ReactNode;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <View style={{ gap: 12 }}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={12}
        onPress={() => setOpen((value) => !value)}
        style={[s.inline, !Icon && { alignSelf: 'flex-start', gap: 4 }]}
      >
        {Icon ? <Icon size={20} color={colors.primary} /> : null}
        <Text style={Icon ? [s.title, s.grow] : s.muted}>{title}</Text>
        <Chevron size={Icon ? 18 : 16} color={colors.textMuted} />
      </TouchableOpacity>
      {open ? children : null}
    </View>
  );
}

/** A section's icon on a round pastel tile. */
export function SectionIcon({
  icon: Icon,
  background,
  color,
}: {
  icon: LucideIcon;
  background: string;
  color: string;
}) {
  return (
    <View
      style={{
        width: 42,
        height: 42,
        borderRadius: 21,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: background,
      }}
    >
      <Icon size={21} color={color} />
    </View>
  );
}
