import { StyleSheet, Text } from 'react-native';
import { CONVERSATION_REVIEW_NOTICE } from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';

/** Tells the people in a direct or group message that staff can review it. */
export function ReviewNotice() {
  const { colors } = useTheme();
  return (
    <Text style={[styles.text, { color: colors.textMuted }]}>
      {CONVERSATION_REVIEW_NOTICE}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: 12, textAlign: 'center', paddingHorizontal: 16, paddingVertical: 4 },
});
