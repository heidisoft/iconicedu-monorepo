import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Check } from 'lucide-react-native';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';

/** A finished step: its answer, and Change to reopen it while that is possible. */
export function DoneStep({
  name,
  summary,
  onChange,
  s,
}: {
  /** What Change changes, as in "Change the subject". */
  name: string;
  summary: string;
  onChange?: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const answer = (
    <>
      <Check size={16} strokeWidth={2.5} color={colors.primary} />
      <Text style={s.doneText} numberOfLines={1}>
        {summary}
      </Text>
    </>
  );
  if (!onChange) return <View style={s.done}>{answer}</View>;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`Change the ${name}`}
      accessibilityValue={{ text: summary }}
      onPress={onChange}
      style={s.done}
    >
      {answer}
      <Text style={s.doneChange}>Change</Text>
    </TouchableOpacity>
  );
}

/** The one open step. */
export function OpenStep({
  title,
  testID,
  children,
  s,
}: {
  title: string;
  testID?: string;
  children: React.ReactNode;
  s: BookingStyles;
}) {
  return (
    <View style={s.card} testID={testID}>
      <Text accessibilityRole="header" style={s.stepTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** One of several answers as a round button; dashed ones ask the team instead. */
export function ChoicePill({
  label,
  selected = false,
  dashed = false,
  disabled = false,
  onPress,
  s,
}: {
  label: string;
  selected?: boolean;
  dashed?: boolean;
  disabled?: boolean;
  onPress: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        s.pill,
        dashed && s.pillDashed,
        selected && s.pillSelected,
        disabled && s.disabled,
      ]}
    >
      <Text style={[s.pillText, selected && s.pillTextSelected]}>{label}</Text>
      {selected ? (
        <Check size={16} strokeWidth={2.5} color={colors.actionForeground} />
      ) : null}
    </TouchableOpacity>
  );
}

export function RadioMark({ on, s }: { on: boolean; s: BookingStyles }) {
  return (
    <View style={[s.radio, on && s.radioOn]}>
      {on ? <View style={s.radioDot} /> : null}
    </View>
  );
}
