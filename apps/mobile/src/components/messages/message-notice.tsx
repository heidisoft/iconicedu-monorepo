import { createContext, useContext, useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { MessageAcknowledgementsVM, MessageVM } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';

/** What a conversation lets people do with an announcement's notice (ADR-028 §8). */
export type MessageNoticeActions = {
  currentProfileId: string | null;
  canAcknowledge: boolean;
  canSeeWho: (message: MessageVM) => boolean;
  acknowledge: (messageId: string, acknowledged: boolean) => Promise<void>;
  listAcknowledgements: (messageId: string) => Promise<MessageAcknowledgementsVM>;
};

export const MessageNoticeContext = createContext<MessageNoticeActions | null>(null);

const people = (count: number) => (count === 1 ? '1 person has' : `${count} people have`);

/** "Urgent", and "I've read this" for announcements that ask. */
export function MessageNotice({
  message,
  colors,
}: {
  message: MessageVM;
  colors: AppColors;
}) {
  const notice = message.notice;
  const actions = useContext(MessageNoticeContext);
  const [mine, setMine] = useState(notice?.acknowledgedByMe ?? false);
  const [count, setCount] = useState(notice?.acknowledgedCount ?? 0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setMine(notice?.acknowledgedByMe ?? false);
    setCount(notice?.acknowledgedCount ?? 0);
  }, [notice?.acknowledgedByMe, notice?.acknowledgedCount]);
  if (!notice) return null;

  const isOwn = actions?.currentProfileId === message.core.sender.ids.id;
  const canConfirm = Boolean(actions?.canAcknowledge) && !isOwn;
  const toggle = async () => {
    if (!actions) return;
    const next = !mine;
    setSaving(true);
    setMine(next);
    setCount((value) => Math.max(0, value + (next ? 1 : -1)));
    try {
      await actions.acknowledge(message.ids.id, next);
    } catch {
      setMine(!next);
      setCount((value) => Math.max(0, value + (next ? -1 : 1)));
      Alert.alert('Not saved', 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };
  const showWho = async () => {
    if (!actions) return;
    try {
      const list = await actions.listAcknowledgements(message.ids.id);
      Alert.alert(
        `${list.people.length} of ${list.memberCount} members`,
        list.people.map((person) => person.displayName).join('\n') || 'Nobody yet.',
      );
    } catch {
      Alert.alert('Not loaded', 'Could not load who has read it.');
    }
  };

  return (
    <View style={styles.row} testID="message-notice">
      {notice.urgent ? (
        <View
          style={[
            styles.pill,
            { backgroundColor: colors.warningSubtle, borderColor: colors.warning },
          ]}
        >
          <Text style={[styles.pillText, { color: colors.warning }]}>⚠ Urgent</Text>
        </View>
      ) : null}
      {notice.asksAcknowledgement ? (
        <>
          {canConfirm ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ selected: mine, disabled: saving }}
              disabled={saving}
              onPress={() => void toggle()}
              style={[
                styles.button,
                {
                  borderColor: colors.border,
                  backgroundColor: mine ? colors.successSubtle : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  { color: mine ? colors.success : colors.text },
                ]}
              >
                {mine ? '✓ You’ve read this' : 'I’ve read this'}
              </Text>
            </TouchableOpacity>
          ) : null}
          {actions?.canSeeWho(message) ? (
            <TouchableOpacity accessibilityRole="button" onPress={() => void showWho()}>
              <Text style={[styles.count, { color: colors.textMuted }]}>
                {people(count)} read this
              </Text>
            </TouchableOpacity>
          ) : (
            <Text style={[styles.count, { color: colors.textMuted }]}>
              {people(count)} read this
            </Text>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 12, fontWeight: '600' },
  button: {
    minHeight: 32,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  buttonText: { fontSize: 13, fontWeight: '600' },
  count: { fontSize: 12 },
});
