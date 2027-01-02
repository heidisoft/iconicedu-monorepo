import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { ClassSessionCompletionDisputeCategory } from '@iconicedu/shared-types';
import { PROBLEM_CATEGORIES } from '@/lib/sessions/problem-categories';
import type { AppColors } from '@/lib/theme';

const REASON_MAX_LENGTH = 500;

type Props = {
  /** The session to report; null keeps the sheet closed. */
  sessionId: string | null;
  explanation: string;
  colors: AppColors;
  testID?: string;
  onClose: () => void;
  /** Rejects with the message to show when it could not be sent. */
  onSubmit: (
    category: ClassSessionCompletionDisputeCategory,
    reason: string | null,
  ) => Promise<void>;
};

/** Says what went wrong at a session: a category and optional details. */
export function SessionProblemSheet({
  sessionId,
  explanation,
  colors,
  testID,
  onClose,
  onSubmit,
}: Props) {
  const [category, setCategory] = useState<ClassSessionCompletionDisputeCategory | null>(
    null,
  );
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start every report fresh.
  useEffect(() => {
    setCategory(null);
    setReason('');
    setError(null);
    setSubmitting(false);
  }, [sessionId]);

  const handleSubmit = async () => {
    if (!sessionId || !category || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(category, reason.trim() || null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Something went wrong. Please try again.',
      );
      setSubmitting(false);
    }
  };

  return (
    <NativeSheet
      fullScreen
      visible={sessionId !== null}
      onClose={onClose}
      testID={testID}
    >
      <SheetHeader
        title="Report this session"
        onClose={onClose}
        closeAccessibilityLabel="Close report"
        colors={colors}
      />
      <View style={styles.content}>
        <Text style={[styles.body, { color: colors.textMuted }]}>{explanation}</Text>

        <View accessibilityRole="radiogroup" style={styles.options}>
          {PROBLEM_CATEGORIES.map(({ key, label }) => {
            const selected = key === category;
            return (
              <TouchableOpacity
                key={key}
                style={[
                  styles.option,
                  {
                    borderColor: selected ? colors.action : colors.border,
                    backgroundColor: selected ? colors.actionSubtle : colors.card,
                  },
                ]}
                onPress={() => setCategory(key)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={label}
              >
                <View
                  style={[
                    styles.radio,
                    { borderColor: selected ? colors.action : colors.textFaint },
                  ]}
                >
                  {selected ? (
                    <View style={[styles.radioDot, { backgroundColor: colors.action }]} />
                  ) : null}
                </View>
                <Text style={[styles.optionText, { color: colors.text }]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Add details (optional)"
          placeholderTextColor={colors.textFaint}
          maxLength={REASON_MAX_LENGTH}
          multiline
          accessibilityLabel="Report details"
          style={[
            styles.input,
            {
              color: colors.text,
              borderColor: colors.border,
              backgroundColor: colors.inputBg,
            },
          ]}
        />

        {error ? (
          <Text style={[styles.error, { color: colors.red }]}>{error}</Text>
        ) : null}

        <TouchableOpacity
          style={[
            styles.submit,
            {
              backgroundColor: colors.action,
              opacity: category && !submitting ? 1 : 0.5,
            },
          ]}
          onPress={() => void handleSubmit()}
          disabled={!category || submitting}
          accessibilityRole="button"
          accessibilityLabel="Submit report"
          accessibilityState={{ disabled: !category || submitting }}
        >
          {submitting ? (
            <ActivityIndicator color={colors.actionForeground} />
          ) : (
            <Text style={[styles.submitText, { color: colors.actionForeground }]}>
              Submit report
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 16, gap: 14 },
  body: { fontSize: 14, lineHeight: 20 },
  options: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  optionText: { fontSize: 15, fontWeight: '500' },
  input: {
    minHeight: 80,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    textAlignVertical: 'top',
  },
  error: { fontSize: 13 },
  submit: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: { fontSize: 16, fontWeight: '700' },
});
