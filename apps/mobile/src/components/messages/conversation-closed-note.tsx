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
import {
  CommunityRulesSheet,
  joinFailure,
  needsRulesFirst,
} from '@/components/messages/community-rules-sheet';
import { useTheme } from '@/providers/theme-provider';

/** Shown where the composer would be: why they can't post, and a way in if there is one. */
export function ConversationClosedNote({
  access,
  onJoin,
  onContactSupport,
}: {
  access: ConversationAccessVM | null;
  onJoin?: (agreedToRules?: boolean) => Promise<void>;
  /** In announcements, where to take a question instead. */
  onContactSupport?: (() => void) | null;
}) {
  const { colors } = useTheme();
  const [joining, setJoining] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const joinLabel = access?.isMember ? 'Read the rules' : 'Join channel';

  const join = async (agreed = false) => {
    setJoining(true);
    setFailure(null);
    try {
      if (agreed) await onJoin?.(true);
      else await onJoin?.();
      setShowRules(false);
    } catch (error) {
      const askFirst = !agreed && needsRulesFirst(error);
      setShowRules(askFirst);
      if (!askFirst) setFailure(joinFailure(error));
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
        {failure ??
          (access?.reason
            ? CONVERSATION_REFUSAL_MESSAGES[access.reason]
            : 'This conversation is read only')}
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
      {(access?.canJoin || access?.needsAgreement) && onJoin ? (
        <TouchableOpacity
          style={[styles.button, { backgroundColor: colors.teal }]}
          onPress={() => (access.needsAgreement ? setShowRules(true) : void join())}
          disabled={joining}
          accessibilityRole="button"
          accessibilityLabel={joinLabel}
        >
          {joining ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.buttonText}>{joinLabel}</Text>
          )}
        </TouchableOpacity>
      ) : null}
      <CommunityRulesSheet
        visible={showRules}
        busy={joining}
        colors={colors}
        onAgree={() => void join(true)}
        onClose={() => setShowRules(false)}
      />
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
