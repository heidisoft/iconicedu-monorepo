import React, { useState } from 'react';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { OpenStep } from './booking-steps';

export type BookingRequest = {
  subject: string;
  reason: 'no_tutor' | 'no_openings' | 'other';
};

/** The request step: a short note to the team about a class nobody can book yet. */
export function BookingRequestForm({
  request,
  learnerName,
  busy,
  onCancel,
  onSend,
  s,
}: {
  request: BookingRequest;
  learnerName: string;
  busy: boolean;
  onCancel: () => void;
  onSend: (details: { subject: string; goals: string; notes: string }) => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [otherSubject, setOtherSubject] = useState('');
  const [goals, setGoals] = useState('');
  const [notes, setNotes] = useState('');
  const asksSubject = request.reason === 'other';
  const blocked = busy || (asksSubject && !otherSubject.trim());
  const field = (
    label: string,
    value: string,
    onChangeText: (text: string) => void,
    multiline = true,
  ) => (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={colors.textMuted}
      value={value}
      maxLength={multiline ? 2000 : 80}
      multiline={multiline}
      onChangeText={onChangeText}
      style={[s.input, multiline && { minHeight: 76, textAlignVertical: 'top' }]}
    />
  );
  return (
    <OpenStep title="Request this class" testID="booking-class-request" s={s}>
      <Text style={s.muted}>
        {request.reason === 'no_openings'
          ? `No ${request.subject} tutor has an opening in the next few months. `
          : ''}
        Tell us what {learnerName} needs and our team will find a tutor. You will get a
        reply in a Class Requests conversation; nothing is booked or charged.
      </Text>
      {asksSubject && field('Which subject?', otherSubject, setOtherSubject, false)}
      {field('What would you like help with? (optional)', goals, setGoals)}
      {field('Anything else we should know? (optional)', notes, setNotes)}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: blocked }}
        disabled={blocked}
        onPress={() =>
          onSend({
            subject: asksSubject ? otherSubject.trim() : request.subject,
            goals: goals.trim(),
            notes: notes.trim(),
          })
        }
        style={[s.button, blocked && s.disabled]}
      >
        <Text style={s.buttonText}>Send request</Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={busy}
        onPress={onCancel}
        style={s.secondaryButton}
      >
        <Text style={s.secondaryButtonText}>Cancel request</Text>
      </TouchableOpacity>
    </OpenStep>
  );
}
