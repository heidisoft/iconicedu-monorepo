import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  MESSAGE_REPORT_NOTE_MAX_LENGTH,
  MESSAGE_REPORT_REASONS,
  MESSAGE_REPORT_REASON_DETAILS,
  type MessageReportReason,
} from '@iconicedu/shared-types';
import { SheetHeader } from '@/components/sheets/option-sheet';
import type { AppColors } from '@/lib/theme';

/** Why, an optional note, and then what happens next. Shown inside the message sheet. */
export function ReportMessageForm({
  colors,
  onSend,
  onBack,
  onDone,
}: {
  colors: AppColors;
  onSend: (reason: MessageReportReason, note: string) => Promise<void>;
  onBack: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<MessageReportReason | null>(null);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'choosing' | 'sending' | 'sent'>('choosing');
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!reason || state === 'sending') return;
    setState('sending');
    setError(null);
    try {
      await onSend(reason, note.trim());
      setState('sent');
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : 'The report could not be sent. Try again.',
      );
      setState('choosing');
    }
  };

  const button = (label: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        { backgroundColor: colors.action, opacity: disabled ? 0.5 : 1 },
      ]}
    >
      {state === 'sending' ? (
        <ActivityIndicator color={colors.actionForeground} />
      ) : (
        <Text style={[styles.buttonText, { color: colors.actionForeground }]}>
          {label}
        </Text>
      )}
    </TouchableOpacity>
  );

  if (state === 'sent') {
    return (
      <View style={styles.body}>
        <Text accessibilityRole="header" style={[styles.thanks, { color: colors.text }]}>
          Thank you for telling us
        </Text>
        <Text style={[styles.text, { color: colors.textMuted }]}>
          {reason === 'child_safety'
            ? 'The people responsible for safety at the academy have been told. If a child is in danger right now, call your local emergency number.'
            : 'Someone at the academy will look at it. The person who wrote it isn’t told who reported it.'}
        </Text>
        {button('Done', onDone)}
      </View>
    );
  }

  return (
    <View>
      <SheetHeader title="Report message" onBack={onBack} colors={colors} />
      <View style={styles.body}>
        <Text style={[styles.text, { color: colors.textMuted }]}>
          The academy gets a copy of this message and a few around it. The person who
          wrote it isn’t told who reported it.
        </Text>
        <View accessibilityRole="radiogroup">
          {MESSAGE_REPORT_REASONS.map((key) => {
            const { label, description } = MESSAGE_REPORT_REASON_DETAILS[key];
            const checked = reason === key;
            return (
              <TouchableOpacity
                key={key}
                accessibilityRole="radio"
                accessibilityLabel={label}
                accessibilityHint={description}
                accessibilityState={{ checked }}
                onPress={() => setReason(key)}
                style={styles.reason}
              >
                <View
                  style={[
                    styles.dot,
                    { borderColor: checked ? colors.action : colors.border },
                  ]}
                >
                  {checked ? (
                    <View style={[styles.dotFill, { backgroundColor: colors.action }]} />
                  ) : null}
                </View>
                <View style={styles.reasonText}>
                  <Text style={[styles.reasonLabel, { color: colors.text }]}>
                    {label}
                  </Text>
                  <Text style={[styles.reasonHint, { color: colors.textMuted }]}>
                    {description}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
        <TextInput
          accessibilityLabel="Anything we should know? Optional"
          placeholder="Anything we should know? (optional)"
          placeholderTextColor={colors.textMuted}
          value={note}
          onChangeText={setNote}
          maxLength={MESSAGE_REPORT_NOTE_MAX_LENGTH}
          multiline
          style={[
            styles.note,
            {
              color: colors.text,
              borderColor: colors.border,
              backgroundColor: colors.inputBg,
            },
          ]}
        />
        {error ? (
          <Text
            accessibilityRole="alert"
            style={[styles.text, { color: colors.warning }]}
          >
            {error}
          </Text>
        ) : null}
        {button('Send report', () => void send(), !reason || state === 'sending')}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, gap: 12 },
  thanks: { fontSize: 19, fontWeight: '700' },
  text: { fontSize: 14, lineHeight: 20 },
  reason: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingVertical: 4,
  },
  dot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotFill: { width: 10, height: 10, borderRadius: 5 },
  reasonText: { flex: 1 },
  reasonLabel: { fontSize: 15, fontWeight: '600' },
  reasonHint: { fontSize: 13 },
  note: {
    minHeight: 72,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 12,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  button: {
    minHeight: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
