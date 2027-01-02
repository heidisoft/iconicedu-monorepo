import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  payRangeText,
  type GradeChoice,
  type PayAskDraft,
  type PayLineDraft,
  type TutorPayOptionsVM,
} from '@iconicedu/shared-types';
import { currencyOptions, formatMinorMoney } from '@iconicedu/utils';
import { ChoiceSelect } from '@/components/forms/choice-select';
import { useTheme } from '@/providers/theme-provider';

const CURRENCIES = currencyOptions().map(({ value, label }) => ({ id: value, label }));

/** ADR-043 §2: the pay a tutor asks for at sign-up. One rate is enough. */
export function EducatorPayFields({
  draft,
  options,
  subjects,
  choices,
  onChange,
}: {
  draft: PayAskDraft;
  options: TutorPayOptionsVM | null;
  /** The subjects chosen just now. */
  subjects: readonly string[];
  choices: readonly GradeChoice[];
  onChange: (draft: PayAskDraft) => void;
}) {
  const { colors } = useTheme();
  const { currency } = draft;
  const lines = draft.lines.filter((line) => subjects.includes(line.subject));
  const range = payRangeText(options, currency, formatMinorMoney);
  const change = (key: string, next: Partial<PayLineDraft>) =>
    onChange({
      ...draft,
      lines: lines.map((line) => (line.key === key ? { ...line, ...next } : line)),
    });
  const input = [
    styles.input,
    {
      color: colors.text,
      backgroundColor: colors.inputBg,
      borderColor: colors.border,
    },
  ];
  const label = [styles.label, { color: colors.text }];
  const muted = [styles.hint, { color: colors.textMuted }];

  return (
    <View>
      <Text style={[styles.title, { color: colors.text }]}>Your pay</Text>
      <Text style={muted}>
        What you’d like to earn for an hour of teaching. One rate is enough.
      </Text>
      <Text style={label}>Paid in</Text>
      <ChoiceSelect
        testID="onboarding-pay-currency"
        label="Paid in"
        title="Choose your currency"
        placeholder="Choose a currency"
        searchPlaceholder="Search currencies"
        value={currency}
        options={CURRENCIES}
        onChange={(next) => onChange({ ...draft, currency: next })}
      />
      <Text style={label}>Hourly rate</Text>
      <TextInput
        testID="onboarding-pay-rate"
        accessibilityLabel="Hourly rate"
        value={draft.rate}
        onChangeText={(rate) => onChange({ ...draft, rate })}
        placeholder={currency ? `Amount in ${currency}` : 'Amount per hour'}
        placeholderTextColor={colors.textMuted}
        keyboardType="decimal-pad"
        style={input}
      />
      {range ? <Text style={muted}>{range}</Text> : null}
      {lines.map((line, index) => (
        <View
          key={line.key}
          accessibilityLabel={`Different rate ${index + 1}`}
          style={[styles.line, { borderColor: colors.border }]}
        >
          <ChoiceSelect
            label={`Subject for rate ${index + 1}`}
            title="Choose a subject"
            value={line.subject}
            options={subjects.map((subject) => ({ id: subject, label: subject }))}
            onChange={(subject) => change(line.key, { subject })}
          />
          <ChoiceSelect
            label={`Grades for rate ${index + 1}`}
            title="Choose grades"
            value={line.grades}
            options={choices.map((choice) => ({ id: choice.value, label: choice.label }))}
            onChange={(grades) => change(line.key, { grades })}
          />
          <TextInput
            accessibilityLabel={`Hourly rate ${index + 1}`}
            value={line.rate}
            onChangeText={(rate) => change(line.key, { rate })}
            keyboardType="decimal-pad"
            style={input}
          />
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Remove rate ${index + 1}`}
            onPress={() =>
              onChange({ ...draft, lines: lines.filter(({ key }) => key !== line.key) })
            }
            style={styles.link}
          >
            <Text style={[styles.linkText, { color: colors.textMuted }]}>Remove</Text>
          </TouchableOpacity>
        </View>
      ))}
      {subjects.length ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() =>
            onChange({
              ...draft,
              lines: [
                ...lines,
                {
                  key: String(Math.max(0, ...lines.map(({ key }) => Number(key))) + 1),
                  subject: subjects[0]!,
                  grades: 'all',
                  rate: draft.rate,
                },
              ],
            })
          }
          style={styles.link}
        >
          <Text style={[styles.linkText, { color: colors.teal }]}>
            Different rate for a subject or grade
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  hint: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  input: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    fontSize: 17,
    marginBottom: 12,
  },
  line: { borderWidth: 1, borderRadius: 16, padding: 12, marginBottom: 12 },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { fontSize: 15, fontWeight: '600' },
});
