import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import {
  Archive,
  AtSign,
  Bell,
  BellOff,
  Clock,
  Eye,
  EyeOff,
  MailOpen,
  Mail,
  type LucideIcon,
} from 'lucide-react-native';
import { NativeSheet } from '@/components/sheets/native-sheet';
import {
  OptionIcon,
  OptionRow,
  SheetHeader,
  optionSheetStyles,
  type OptionTone,
} from '@/components/sheets/option-sheet';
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
  { label: string; Icon: LucideIcon; tone: OptionTone; destructive?: boolean }
> = {
  'mark-read': { label: 'Mark as read', Icon: MailOpen, tone: 'periwinkle' },
  'mark-unread': { label: 'Mark as unread', Icon: Mail, tone: 'periwinkle' },
  hide: { label: 'Hide', Icon: EyeOff, tone: 'neutral' },
  show: { label: 'Show in list', Icon: Eye, tone: 'neutral' },
  archive: { label: 'Archive', Icon: Archive, tone: 'danger', destructive: true },
};

const MODE_ICONS: Record<NotificationConversationMode, LucideIcon> = {
  normal: Bell,
  mentions_only: AtSign,
  muted_until: Clock,
  muted_until_enabled: BellOff,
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
    <NativeSheet visible={visible} onClose={onClose}>
      <View testID="conversation-actions-sheet">
        <SheetHeader
          title={page === 'notifications' ? 'Notifications' : title}
          onBack={page === 'notifications' ? () => setPage('menu') : undefined}
          busy={saving}
          colors={colors}
        />
        <View style={optionSheetStyles.body}>
          {page === 'menu'
            ? actions.map((key) => {
                if (key === 'notifications') {
                  return (
                    <OptionRow
                      key={key}
                      leading={
                        <OptionIcon
                          Icon={muted ? BellOff : Bell}
                          tone="peach"
                          colors={colors}
                        />
                      }
                      label="Notifications"
                      value={modeSummary ?? '…'}
                      trailing="chevron"
                      onPress={() => setPage('notifications')}
                      colors={colors}
                    />
                  );
                }
                const { label, Icon, tone, destructive } = ACTION_COPY[key];
                return (
                  <OptionRow
                    key={key}
                    leading={<OptionIcon Icon={Icon} tone={tone} colors={colors} />}
                    label={label}
                    destructive={destructive}
                    onPress={() => onAction(key)}
                    colors={colors}
                  />
                );
              })
            : NOTIFICATION_MODE_OPTIONS.map((option) => (
                <OptionRow
                  key={option.key}
                  leading={
                    <OptionIcon
                      Icon={MODE_ICONS[option.mode]}
                      tone={option.mode === 'normal' ? 'leaf' : 'peach'}
                      colors={colors}
                    />
                  }
                  label={option.label}
                  trailing="check"
                  selected={option.key === selectedOptionKey}
                  disabled={saving}
                  onPress={() => void chooseMode(option)}
                  colors={colors}
                />
              ))}
          {page === 'notifications' && mode === 'muted_until' && modeSummary ? (
            <Text style={[styles.footnote, { color: colors.textMuted }]}>
              {modeSummary}
            </Text>
          ) : null}
        </View>
      </View>
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  footnote: { fontSize: 13, paddingHorizontal: 8, paddingTop: 8 },
});
