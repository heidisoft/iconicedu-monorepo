import { StyleSheet, Switch, Text, View } from 'react-native';
import { SUPPORT_CATEGORY_DETAILS } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';

/** Above the composer in the support channel, for the people who ask there. */
export function SupportConfidentialOption({
  value,
  onChange,
  colors,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  colors: AppColors;
}) {
  return (
    <View style={[styles.box, { borderTopColor: colors.border }]}>
      <View style={styles.words}>
        <Text style={[styles.label, { color: colors.text }]}>Ask in confidence</Text>
        <Text style={[styles.hint, { color: colors.textMuted }]}>
          {SUPPORT_CATEGORY_DETAILS.confidential.description}
        </Text>
      </View>
      <Switch
        accessibilityLabel="Ask in confidence"
        accessibilityHint={SUPPORT_CATEGORY_DETAILS.confidential.description}
        value={value}
        onValueChange={onChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  words: { flex: 1, paddingRight: 8 },
  label: { fontSize: 13 },
  hint: { fontSize: 12 },
});
