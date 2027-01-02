import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  attendanceFormStart,
  attendanceOptions,
  type RecordSessionAttendancePayload,
  type SessionBilling,
} from '@iconicedu/shared-types';
import { TickBox } from '@/components/billing/tick-box';
import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import type {
  CompletedSessionRow,
  StaffSession,
} from '@/lib/sessions/completed-sessions';
import type { AppColors } from '@/lib/theme';

const REASON_MIN = 3;
const REASON_MAX = 500;
const MINUTES_MAX = 600;

type Props = {
  /** The session to record; null keeps the sheet closed. */
  row: CompletedSessionRow | null;
  colors: AppColors;
  onClose: () => void;
  /** Rejects with the message to show when it could not be saved. */
  onRecord: (staff: StaffSession, input: RecordSessionAttendancePayload) => Promise<void>;
};

/**
 * Staff say what happened at a session whose families are billed; web's form. Staff who
 * don't decide charges use it too: an absence or a short lesson then waits for an approver,
 * who finds it filled in (ADR-044).
 */
export function RecordAttendanceSheet({ row, colors, onClose, onRecord }: Props) {
  const [saving, setSaving] = useState(false);
  const staff = row?.staff;
  return (
    <NativeSheet
      fullScreen
      visible={row !== null}
      dismissible={!saving}
      onClose={onClose}
      testID="record-attendance-sheet"
    >
      <SheetHeader
        title="What happened at this lesson?"
        onClose={onClose}
        closeAccessibilityLabel="Close attendance"
        colors={colors}
      />
      {row && staff?.billing ? (
        <AttendanceForm
          key={row.id}
          row={row}
          staff={staff}
          billing={staff.billing}
          colors={colors}
          saving={saving}
          onSubmit={async (input) => {
            setSaving(true);
            try {
              await onRecord(staff, input);
            } finally {
              setSaving(false);
            }
          }}
        />
      ) : null}
    </NativeSheet>
  );
}

function AttendanceForm({
  row,
  staff,
  billing,
  colors: C,
  saving,
  onSubmit,
}: {
  row: CompletedSessionRow;
  staff: StaffSession;
  billing: SessionBilling;
  colors: AppColors;
  saving: boolean;
  onSubmit: (input: RecordSessionAttendancePayload) => Promise<void>;
}) {
  const { students, proposal, canDecide } = billing;
  const { session, scheduledMinutes, settled } = staff;
  const [form, setForm] = useState(() =>
    attendanceFormStart(billing, scheduledMinutes, session.verifiedMinutes),
  );
  const [error, setError] = useState<string | null>(null);

  const { outcome, absent } = form;
  const completed = outcome === 'completed';
  const minutes = Number(form.minutes);
  const reason = form.reason.trim();
  const fullLesson = completed && !absent.length && minutes === scheduledMinutes;
  const reasonRequired = settled || !fullLesson;
  const handsOver = !canDecide && !fullLesson;
  const submitLabel = handsOver ? 'Send for approval' : 'Record attendance';

  const problem = () => {
    if (completed && absent.length === students.length)
      return 'Nobody is ticked. Choose “No students attended” instead.';
    if (
      completed &&
      !(Number.isInteger(minutes) && minutes >= 1 && minutes <= MINUTES_MAX)
    )
      return `Enter the minutes taught, from 1 to ${MINUTES_MAX}.`;
    if (
      reasonRequired ? reason.length < REASON_MIN : reason && reason.length < REASON_MIN
    )
      return 'Give a reason, in a few words.';
    return null;
  };

  const submit = async () => {
    const wrong = problem();
    setError(wrong);
    if (wrong) return;
    try {
      await onSubmit({
        scheduleId: session.scheduleId,
        occurrenceKey: session.occurrenceKey,
        outcome,
        absentEnrollmentIds: completed && absent.length ? absent : undefined,
        verifiedMinutes: completed ? minutes : undefined,
        reason: reason || undefined,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record attendance.');
    }
  };

  const field = [
    styles.input,
    { color: C.text, borderColor: C.border, backgroundColor: C.inputBg },
  ];

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.body, { color: C.textMuted }]}>
        {row.title} ·{' '}
        {new Date(row.startsAt).toLocaleString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })}
      </Text>

      {proposal && canDecide ? (
        <View style={[styles.notice, { backgroundColor: C.warningSubtle }]}>
          <Text style={[styles.body, { color: C.text }]}>
            {proposal.recordedByName ?? 'A staff member'} recorded this. Nobody is charged
            until you save it, as it is or changed.
          </Text>
        </View>
      ) : null}

      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="What happened"
        style={styles.options}
      >
        {attendanceOptions(billing).map(({ value, label, effect }) => {
          const selected = value === outcome;
          return (
            <TouchableOpacity
              key={value}
              style={[
                styles.option,
                {
                  borderColor: selected ? C.action : C.border,
                  backgroundColor: selected ? C.actionSubtle : C.card,
                },
              ]}
              onPress={() => {
                setForm((current) => ({ ...current, outcome: value }));
                setError(null);
              }}
              disabled={saving}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, disabled: saving }}
              accessibilityLabel={label}
              accessibilityHint={effect}
            >
              <View
                style={[styles.radio, { borderColor: selected ? C.action : C.textFaint }]}
              >
                {selected ? (
                  <View style={[styles.radioDot, { backgroundColor: C.action }]} />
                ) : null}
              </View>
              <View style={styles.optionBody}>
                <Text style={[styles.label, { color: C.text }]}>{label}</Text>
                <Text style={[styles.hint, { color: C.textMuted }]}>{effect}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {completed && students.length > 1 ? (
        <View style={styles.group}>
          <Text style={[styles.label, { color: C.text }]}>Who attended</Text>
          {students.map(({ enrollmentId, learnerName, noShowBillable }) => {
            const missed = absent.includes(enrollmentId);
            return (
              <TickBox
                key={enrollmentId}
                checked={!missed}
                label={learnerName}
                terms={
                  !missed
                    ? undefined
                    : !canDecide
                      ? 'Missed it'
                      : noShowBillable
                        ? 'Missed it, still charged'
                        : 'Missed it, not charged'
                }
                disabled={saving}
                onPress={() =>
                  setForm((current) => ({
                    ...current,
                    absent: missed
                      ? current.absent.filter((id) => id !== enrollmentId)
                      : [...current.absent, enrollmentId],
                  }))
                }
              />
            );
          })}
        </View>
      ) : null}

      {completed ? (
        <View style={styles.group}>
          <Text style={[styles.label, { color: C.text }]}>Minutes taught</Text>
          <TextInput
            value={form.minutes}
            onChangeText={(value) =>
              setForm((current) => ({ ...current, minutes: value.replace(/\D/g, '') }))
            }
            keyboardType="number-pad"
            maxLength={3}
            editable={!saving}
            accessibilityLabel="Minutes taught"
            style={field}
          />
          <Text style={[styles.hint, { color: C.textMuted }]}>
            Scheduled for {scheduledMinutes} minutes.
          </Text>
        </View>
      ) : null}

      <View style={styles.group}>
        <Text style={[styles.label, { color: C.text }]}>
          {reasonRequired ? 'Reason' : 'Reason (optional)'}
        </Text>
        <TextInput
          value={form.reason}
          onChangeText={(value) => setForm((current) => ({ ...current, reason: value }))}
          placeholder="What you were told or saw"
          placeholderTextColor={C.textFaint}
          maxLength={REASON_MAX}
          multiline
          editable={!saving}
          accessibilityLabel="Reason"
          style={[field, styles.multiline]}
        />
      </View>

      {handsOver ? (
        <Text style={[styles.body, { color: C.textMuted }]}>
          This needs approval. The family isn’t charged until then.
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={[styles.body, { color: C.red }]}>
          {error}
        </Text>
      ) : null}

      <TouchableOpacity
        style={[styles.submit, { backgroundColor: C.action, opacity: saving ? 0.5 : 1 }]}
        onPress={() => void submit()}
        disabled={saving}
        accessibilityRole="button"
        accessibilityLabel={submitLabel}
        accessibilityState={{ disabled: saving, busy: saving }}
      >
        {saving ? (
          <ActivityIndicator color={C.actionForeground} />
        ) : (
          <Text style={[styles.submitText, { color: C.actionForeground }]}>
            {submitLabel}
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 32, gap: 16 },
  body: { fontSize: 14, lineHeight: 20 },
  notice: { borderRadius: 12, padding: 12 },
  options: { gap: 8 },
  option: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  optionBody: { flex: 1, gap: 2 },
  radio: {
    width: 18,
    height: 18,
    marginTop: 1,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  group: { gap: 8 },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 18 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  multiline: { minHeight: 80, textAlignVertical: 'top' },
  submit: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: { fontSize: 16, fontWeight: '700' },
});
