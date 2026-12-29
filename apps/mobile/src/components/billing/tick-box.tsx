import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '@/providers/theme-provider';

/** A box to tick with its label, and its terms underneath when it has any. */
export function TickBox({
  checked,
  label,
  terms,
  disabled = false,
  onPress,
}: {
  checked: boolean;
  label: string;
  terms?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors: C } = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={terms ? `${label}. ${terms}` : label}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, disabled && styles.disabled]}
    >
      <View
        style={[
          styles.box,
          { borderColor: checked ? C.action : C.textFaint },
          checked && { backgroundColor: C.action },
        ]}
      >
        {checked ? <Check size={15} strokeWidth={3} color={C.actionForeground} /> : null}
      </View>
      <View style={styles.text}>
        <Text style={[styles.label, { color: C.text }]}>{label}</Text>
        {terms ? (
          <Text style={[styles.terms, { color: C.textMuted }]}>{terms}</Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 4 },
  disabled: { opacity: 0.5 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 3 },
  label: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  terms: { fontSize: 13, lineHeight: 18 },
});
