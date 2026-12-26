import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { COMMUNITY_RULES } from '@iconicedu/shared-types';
import { NativeSheet } from '@/components/sheets/native-sheet';
import { ApiError } from '@/lib/api/http-client';
import type { AppColors } from '@/lib/theme';

/** Whether a join was refused only because a community's rules come first. */
export function needsRulesFirst(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.body as { reason?: unknown } | undefined)?.reason === 'agree_first'
  );
}

/** What to say when joining failed: the API's own words for a refusal. */
export function joinFailure(error: unknown): string {
  return error instanceof ApiError && error.status === 403
    ? error.message
    : 'Could not join. Try again.';
}

/** A community's rules, agreed to before taking part (ADR-028 §10). */
export function CommunityRulesSheet({
  visible,
  busy,
  colors,
  onAgree,
  onClose,
}: {
  visible: boolean;
  busy: boolean;
  colors: AppColors;
  onAgree: () => void;
  onClose: () => void;
}) {
  return (
    <NativeSheet visible={visible} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
          Community rules
        </Text>
        <Text style={[styles.text, { color: colors.textMuted }]}>
          Agree to these before you take part.
        </Text>
        {COMMUNITY_RULES.map((rule) => (
          <View key={rule} style={styles.rule}>
            <Text style={[styles.text, { color: colors.text }]}>•</Text>
            <Text style={[styles.text, styles.ruleText, { color: colors.text }]}>
              {rule}
            </Text>
          </View>
        ))}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="I agree"
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={onAgree}
          style={[styles.button, { backgroundColor: colors.action }]}
        >
          {busy ? (
            <ActivityIndicator color={colors.actionForeground} />
          ) : (
            <Text style={[styles.buttonText, { color: colors.actionForeground }]}>
              I agree
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: 12 },
  title: { fontSize: 19, fontWeight: '700' },
  text: { fontSize: 15, lineHeight: 21 },
  rule: { flexDirection: 'row', gap: 8 },
  ruleText: { flex: 1 },
  button: {
    minHeight: 46,
    borderRadius: 23,
    marginTop: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
