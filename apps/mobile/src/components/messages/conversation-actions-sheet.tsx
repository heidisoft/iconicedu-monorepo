import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Archive,
  Bell,
  BellOff,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  MailOpen,
  Mail,
} from 'lucide-react-native';
import type { NotificationConversationMode } from '@iconicedu/shared-types';
import type { AppColors } from '@/lib/theme';
import {
  fetchConversationNotificationMode,
  setConversationNotificationMode,
} from '@/lib/api/queries';
import {
  NOTIFICATION_MODE_OPTIONS,
  buildConversationModePayload,
  describeNotificationMode,
  isMutedNotificationMode,
} from './notification-mode-section';
import type { ConversationActionKey } from '@/lib/messages/conversation-actions';
import { reportMobileObservedError } from '@/lib/analytics/report-error';

export type ConversationNotificationTarget = {
  orgId: string;
  profileId: string;
  scopeKind: 'channel' | 'learning_space';
  scopeId: string;
};

const ACTION_COPY: Record<
  Exclude<ConversationActionKey, 'notifications'>,
  { label: string; Icon: typeof Mail; destructive?: boolean }
> = {
  'mark-read': { label: 'Mark as read', Icon: MailOpen },
  'mark-unread': { label: 'Mark as unread', Icon: Mail },
  hide: { label: 'Hide', Icon: EyeOff },
  show: { label: 'Show in list', Icon: Eye },
  archive: { label: 'Archive', Icon: Archive, destructive: true },
};

/**
 * Long-press / "More" menu for a conversation tile. Notification settings open
 * a second page that loads and saves the conversation's own mode.
 */
export function ConversationActionsSheet({
  visible,
  title,
  actions,
  notificationTarget,
  colors,
  onAction,
  onClose,
}: {
  visible: boolean;
  title: string;
  actions: ConversationActionKey[];
  notificationTarget: ConversationNotificationTarget | null;
  colors: AppColors;
  onAction: (key: Exclude<ConversationActionKey, 'notifications'>) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState<'menu' | 'notifications'>('menu');
  const [mode, setMode] = useState<NotificationConversationMode | null>(null);
  const [mutedUntil, setMutedUntil] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) setPage('menu');
  }, [visible]);

  // Load the current mode as soon as the menu opens so the row can show it.
  useEffect(() => {
    if (!visible || !notificationTarget || !actions.includes('notifications')) return;
    let cancelled = false;
    setMode(null);
    fetchConversationNotificationMode(notificationTarget)
      .then((result) => {
        if (cancelled) return;
        setMode(result?.mode ?? 'normal');
        setMutedUntil(result?.mutedUntil ?? null);
      })
      .catch(() => {
        if (!cancelled) setMode('normal');
      });
    return () => {
      cancelled = true;
    };
  }, [visible, notificationTarget, actions]);

  async function chooseMode(option: (typeof NOTIFICATION_MODE_OPTIONS)[number]) {
    if (!notificationTarget || saving) return;
    const payload = buildConversationModePayload(option);
    setSaving(true);
    try {
      await setConversationNotificationMode({ ...notificationTarget, ...payload });
      setMode(payload.mode);
      setMutedUntil(payload.mutedUntil ?? null);
      onClose();
    } catch (error) {
      reportMobileObservedError({
        error,
        source: 'mobile.messages.conversation_actions.notification_mode',
        message: 'Failed to save conversation notification mode from the list',
        context: { scopeKind: notificationTarget.scopeKind, mode: payload.mode },
      });
      Alert.alert('Unable to update notifications', 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  const muted = mode ? isMutedNotificationMode(mode) : false;
  const modeSummary = mode ? describeNotificationMode(mode, mutedUntil) : null;
  const selectedOptionKey = (() => {
    if (!mode) return null;
    if (mode === 'muted_until') return null; // a timed mute has no fixed option
    return NOTIFICATION_MODE_OPTIONS.find((option) => option.mode === mode)?.key ?? null;
  })();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={page === 'notifications' ? () => setPage('menu') : onClose}
      statusBarTranslucent
    >
      <Pressable
        style={[styles.overlay, { backgroundColor: colors.modalOverlay }]}
        onPress={onClose}
        accessibilityLabel="Close conversation actions"
      >
        <Pressable
          style={[
            styles.sheet,
            { backgroundColor: colors.card, paddingBottom: 12 + insets.bottom },
          ]}
          testID="conversation-actions-sheet"
        >
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <View style={styles.header}>
            {page === 'notifications' ? (
              <TouchableOpacity
                onPress={() => setPage('menu')}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Back to conversation actions"
              >
                <ChevronLeft size={22} color={colors.text} />
              </TouchableOpacity>
            ) : null}
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
              {page === 'notifications' ? 'Notifications' : title}
            </Text>
            {saving ? <ActivityIndicator size="small" color={colors.action} /> : null}
          </View>

          {page === 'menu'
            ? actions.map((key) => {
                if (key === 'notifications') {
                  const Icon = muted ? BellOff : Bell;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={styles.row}
                      onPress={() => setPage('notifications')}
                      accessibilityRole="button"
                      accessibilityLabel="Notifications"
                      accessibilityValue={modeSummary ? { text: modeSummary } : undefined}
                    >
                      <Icon size={20} color={colors.text} />
                      <Text style={[styles.rowLabel, { color: colors.text }]}>
                        Notifications
                      </Text>
                      {modeSummary ? (
                        <Text
                          style={[styles.rowValue, { color: colors.textMuted }]}
                          numberOfLines={1}
                        >
                          {modeSummary}
                        </Text>
                      ) : (
                        <ActivityIndicator size="small" color={colors.textMuted} />
                      )}
                      <ChevronRight size={18} color={colors.textMuted} />
                    </TouchableOpacity>
                  );
                }
                const { label, Icon, destructive } = ACTION_COPY[key];
                const tint = destructive ? colors.red : colors.text;
                return (
                  <TouchableOpacity
                    key={key}
                    style={styles.row}
                    onPress={() => onAction(key)}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                  >
                    <Icon size={20} color={tint} />
                    <Text style={[styles.rowLabel, { color: tint }]}>{label}</Text>
                  </TouchableOpacity>
                );
              })
            : NOTIFICATION_MODE_OPTIONS.map((option) => {
                const selected = option.key === selectedOptionKey;
                return (
                  <TouchableOpacity
                    key={option.key}
                    style={styles.row}
                    disabled={saving}
                    onPress={() => void chooseMode(option)}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: saving }}
                    accessibilityLabel={option.label}
                  >
                    <Text style={[styles.rowLabel, { color: colors.text }]}>
                      {option.label}
                    </Text>
                    {selected ? <Check size={20} color={colors.action} /> : null}
                  </TouchableOpacity>
                );
              })}
          {page === 'notifications' && mode === 'muted_until' && modeSummary ? (
            <Text style={[styles.footnote, { color: colors.textMuted }]}>
              {modeSummary}
            </Text>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 16,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 12,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  title: { flex: 1, fontSize: 17, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 52,
    paddingVertical: 10,
  },
  rowLabel: { flex: 1, fontSize: 16, fontWeight: '500' },
  rowValue: { fontSize: 14, maxWidth: '45%' },
  footnote: { fontSize: 13, paddingBottom: 8 },
});
