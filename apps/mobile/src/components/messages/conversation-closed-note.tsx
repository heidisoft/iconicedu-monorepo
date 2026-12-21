import { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  CONVERSATION_REFUSAL_MESSAGES,
  type ConversationAccessVM,
} from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';

/** Shown where the composer would be: why they can't post, and a way in if there is one. */
export function ConversationClosedNote({
  access,
  onJoin,
  onContactSupport,
}: {
  access: ConversationAccessVM | null;
  onJoin?: () => Promise<void>;
  /** In announcements, where to take a question instead. */
  onContactSupport?: (() => void) | null;
}) {
  const { colors } = useTheme();
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);

  const join = async () => {
    setJoining(true);
    setFailed(false);
    try {
      await onJoin?.();
    } catch {
      setFailed(true);
    } finally {
      setJoining(false);
    }
  };

  return (
    <View
      style={[
        styles.note,
        { backgroundColor: colors.tealBg, borderTopColor: colors.teal },
      ]}
      testID="conversation-closed-note"
    >
      <Text
        style={[styles.text, { color: colors.teal }]}
        accessibilityLiveRegion="polite"
      >
        {failed
          ? 'Could not join. Try again.'
          : access?.reason
            ? CONVERSATION_REFUSAL_MESSAGES[access.reason]
            : 'This conversation is read only'}
      </Text>
      {onContactSupport && !access?.canJoin && access?.reason !== 'archived' ? (
        <TouchableOpacity
          style={[styles.button, { borderWidth: 1, borderColor: colors.teal }]}
          onPress={onContactSupport}
          accessibilityRole="button"
          accessibilityLabel="Contact support"
        >
          <Text style={[styles.buttonText, { color: colors.teal }]}>Contact support</Text>
        </TouchableOpacity>
      ) : null}
      {access?.canJoin && onJoin ? (
        <TouchableOpacity
          style={[styles.button, { backgroundColor: colors.teal }]}
          onPress={() => void join()}
          disabled={joining}
          accessibilityRole="button"
          accessibilityLabel="Join channel"
        >
          {joining ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Join channel</Text>
          )}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  text: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  button: {
    minHeight: 44,
    borderRadius: 22,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
