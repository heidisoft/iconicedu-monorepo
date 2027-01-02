import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  FAMILY_QUESTION_MAX_LENGTH,
  type FamilyContactVM,
} from '@iconicedu/shared-types';
import { askFamilyQuestion } from '@/lib/api/staff-assignments';
import { generateClientMessageId } from '@/lib/messages/client-message-id';
import { useTheme } from '@/providers/theme-provider';

/** Who reads the question first, in words a parent understands. */
export function questionGoesTo(contact: FamilyContactVM | null): string {
  if (!contact) return 'Your academy’s support team will answer.';
  if (contact.awayUntil && contact.coverName)
    return `${contact.coverName} will answer while ${contact.displayName} is away.`;
  if (contact.awayUntil)
    return `${contact.displayName} is away; the support team will answer.`;
  return `Goes to ${contact.displayName}, who looks after your family.`;
}

/**
 * Ask the family's contact a question without leaving the screen (ADR-029). It
 * is sent to support, which routes it to the family's staff first.
 */
export function AskQuestionSheet({
  orgId,
  contact,
  onClose,
  onOpenConversation,
}: {
  orgId: string;
  /** Who it is for; the sheet is open while this is set. */
  contact: FamilyContactVM | null;
  onClose: () => void;
  /** Opens the support conversation once the question is sent. */
  onOpenConversation?: () => void;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // One id per question, so a retry after a dropped connection sends it once.
  const clientMessageId = useRef(generateClientMessageId());

  useEffect(() => {
    if (contact) return;
    setDraft('');
    setError(null);
    setSent(false);
    clientMessageId.current = generateClientMessageId();
  }, [contact]);

  const send = async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setError(null);
    try {
      await askFamilyQuestion({
        orgId,
        content,
        clientMessageId: clientMessageId.current,
      });
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your question wasn’t sent.');
    } finally {
      setSending(false);
    }
  };

  const button = (
    label: string,
    onPress: () => void,
    primary = false,
    disabled = false,
  ) => (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        primary
          ? { backgroundColor: disabled ? colors.border : colors.teal }
          : { borderColor: colors.border, borderWidth: 1 },
      ]}
    >
      <Text style={[styles.buttonText, { color: primary ? colors.card : colors.text }]}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <Modal
      visible={contact !== null}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!sending) onClose();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <Pressable
          accessibilityLabel="Close"
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (!sending) onClose();
          }}
        />
        <View style={[styles.sheet, { backgroundColor: colors.card }]}>
          {sent ? (
            <>
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: colors.text }]}
              >
                Question sent
              </Text>
              <Text style={[styles.detail, { color: colors.textMuted }]}>
                {contact && !contact.awayUntil
                  ? `${contact.displayName} will reply in Support. We’ll let you know.`
                  : 'You’ll get a reply in Support. We’ll let you know.'}
              </Text>
              <View style={styles.actions}>
                {onOpenConversation
                  ? button('Open the conversation', () => {
                      onClose();
                      onOpenConversation();
                    })
                  : null}
                {button('Done', onClose, true)}
              </View>
            </>
          ) : (
            <>
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: colors.text }]}
              >
                Ask a question
              </Text>
              <Text style={[styles.detail, { color: colors.textMuted }]}>
                {questionGoesTo(contact)}
              </Text>
              <TextInput
                accessibilityLabel="Your question"
                value={draft}
                onChangeText={setDraft}
                maxLength={FAMILY_QUESTION_MAX_LENGTH}
                multiline
                autoFocus
                editable={!sending}
                placeholder="What would you like to ask?"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
              {error ? (
                <Text
                  accessibilityRole="alert"
                  style={[styles.detail, { color: colors.red }]}
                >
                  {error}
                </Text>
              ) : null}
              <View style={styles.actions}>
                {button('Cancel', onClose, false, sending)}
                {button(
                  sending ? 'Sending…' : 'Send',
                  () => void send(),
                  true,
                  sending || !draft.trim(),
                )}
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    padding: 20,
    paddingBottom: 32,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    gap: 12,
  },
  title: { fontSize: 18, fontWeight: '700' },
  detail: { fontSize: 15 },
  input: {
    minHeight: 120,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  button: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
