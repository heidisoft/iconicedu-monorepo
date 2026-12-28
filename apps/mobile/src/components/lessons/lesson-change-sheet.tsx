import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  formatCalendarDate,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CHANGE_COPY,
  LESSON_REASON_MAX,
  OFFER_COPY,
  type FamilyMovePreviewVM,
  type FamilySkipPreviewVM,
  type MyLessonVM,
} from '@iconicedu/shared-types';
import { NativeSheet } from '@/components/sheets/native-sheet';
import { SheetHeader } from '@/components/sheets/option-sheet';
import { ScheduleDateTimePicker } from '@/components/messages/schedule-date-time-picker';
import {
  cancelTutorLesson,
  checkTutorReschedule,
  confirmFamilyLessonSkip,
  confirmFamilyReschedule,
  fetchFamilyRescheduleOptions,
  fetchTutorRescheduleOptions,
  previewFamilyLessonSkip,
  previewFamilyMove,
  rescheduleTutorLesson,
} from '@/lib/api/billing';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import { lessonMoment } from '@/lib/billing/lesson-times';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import type { AppColors } from '@/lib/theme';
import { LessonTimePicker } from './day-times';

export type ChangeableLesson = Pick<
  MyLessonVM,
  | 'role'
  | 'familyId'
  | 'enrollmentId'
  | 'occurrenceKey'
  | 'startAt'
  | 'classroomTitle'
  | 'learnerName'
> &
  Partial<Pick<MyLessonVM, 'canReschedule' | 'freeAfterTutorMove'>>;

export type LessonChange = {
  /** `makeup` rebooks a forgiven late cancellation (#370). */
  mode: 'cancel' | 'reschedule' | 'makeup';
  lesson: ChangeableLesson;
};

type Loaded =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | {
      kind: 'cancel';
      /** Absent for the tutor, whose cancellation never charges the family. */
      preview?: FamilySkipPreviewVM;
    }
  | {
      kind: 'move';
      options: Array<{ startAt: string; endAt: string }>;
      /** Absent for a make-up and for the tutor. */
      preview?: FamilyMovePreviewVM;
    }
  | { kind: 'done'; message: string };

const REASON_MIN = 3;

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

async function load(orgId: string, { mode, lesson }: LessonChange): Promise<Loaded> {
  const target = [
    orgId,
    lesson.familyId,
    lesson.enrollmentId,
    lesson.occurrenceKey,
  ] as const;
  if (lesson.role === 'tutor')
    return mode === 'cancel'
      ? { kind: 'cancel' }
      : {
          kind: 'move',
          options: await fetchTutorRescheduleOptions(
            orgId,
            lesson.enrollmentId,
            lesson.occurrenceKey,
          ),
        };
  if (mode === 'cancel')
    return { kind: 'cancel', preview: await previewFamilyLessonSkip(...target) };
  if (mode === 'makeup')
    return { kind: 'move', options: await fetchFamilyRescheduleOptions(...target) };
  const [preview, options] = await Promise.all([
    previewFamilyMove(...target),
    fetchFamilyRescheduleOptions(...target),
  ]);
  return { kind: 'move', preview, options: preview.allowed ? options : [] };
}

function cancelTerms(preview?: FamilySkipPreviewVM) {
  if (!preview) return LESSON_CHANGE_COPY.tutorCancelTerms;
  if (preview.billable) return 'This lesson will still be charged.';
  if (preview.freeAfterTutorMove) return LESSON_CHANGE_COPY.familyFreeAfterMove;
  if (preview.coveredByAllowance)
    return LATE_CANCEL_ALLOWANCE_COPY.preview(
      preview.makeUpBy && formatCalendarDate(preview.makeUpBy),
    );
  return preview.estimatedCreditReturnMinor > 0
    ? `Estimated credit returned: ${formatMinor(preview.estimatedCreditReturnMinor, preview.currency)}.`
    : 'You will not be charged for this lesson.';
}

function moveTerms(
  { preview, options }: Extract<Loaded, { kind: 'move' }>,
  { mode, lesson }: LessonChange,
) {
  if (lesson.role === 'tutor')
    return options.length
      ? LESSON_CHANGE_COPY.tutorMoveTerms
      : LESSON_CHANGE_COPY.tutorNoTimes;
  if (preview?.allowed === false) return LATE_CANCEL_ALLOWANCE_COPY.moveRefused;
  if (!options.length) return LESSON_CHANGE_COPY.noTimes;
  if (preview?.usesAllowance) return LATE_CANCEL_ALLOWANCE_COPY.moveUses;
  if (mode === 'makeup') return null;
  return lesson.freeAfterTutorMove
    ? LESSON_CHANGE_COPY.familyRepickTerms
    : LESSON_CHANGE_COPY.familyMoveTerms;
}

/**
 * Cancel or move one lesson, after showing what it means. A family cancelling may say why;
 * the tutor always says why, and may move it outside their weekly hours (ADR-041).
 */
export function LessonChangeSheet({
  orgId,
  change,
  onClose,
  onChanged,
  onMoveInstead,
  colors,
  s,
}: {
  orgId: string;
  change: LessonChange | null;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
  /** Offered while cancelling a lesson that can still move. */
  onMoveInstead?: () => void;
  colors: AppColors;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const [selected, setSelected] = useState<string>();
  const [key, setKey] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  // Tutors only: a time they pick themselves, once the API has checked it.
  const [picking, setPicking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [outsideHours, setOutsideHours] = useState(false);

  useEffect(() => {
    if (!change) return;
    let live = true;
    setLoaded({ kind: 'loading' });
    setSelected(undefined);
    setKey(operationKey('skip'));
    setReason('');
    setFailure('');
    setPicking(false);
    setChecking(false);
    setOutsideHours(false);
    load(orgId, change).then(
      (next) => live && setLoaded(next),
      (error: unknown) =>
        live &&
        setLoaded({
          kind: 'error',
          message: errorText(error, 'Could not load this lesson. Try again.'),
        }),
    );
    return () => {
      live = false;
    };
  }, [orgId, change]);

  async function save({ lesson }: LessonChange): Promise<string | undefined> {
    const { familyId, enrollmentId, occurrenceKey } = lesson;
    if (lesson.role === 'tutor') {
      const input = { occurrenceKey, reason: reason.trim(), operationKey: key };
      if (loaded.kind === 'cancel') {
        await cancelTutorLesson(orgId, enrollmentId, input);
        return 'Lesson cancelled. The family has been told.';
      }
      if (!selected) return undefined;
      await rescheduleTutorLesson(orgId, enrollmentId, {
        ...input,
        startAt: selected,
        ...(outsideHours ? { expectedOutsideAvailability: true } : {}),
      });
      return `Lesson moved to ${lessonMoment(selected)}. Everyone has been told.`;
    }
    if (loaded.kind === 'cancel' && loaded.preview) {
      const { preview } = loaded;
      const result = await confirmFamilyLessonSkip(orgId, familyId, enrollmentId, {
        occurrenceKey,
        operationKey: key,
        expectedBillable: preview.billable,
        expectedUsesAllowance: preview.coveredByAllowance,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      if (result.billingStatus === 'failed')
        return 'Lesson cancelled. Billing is still updating.';
      return result.creditReturnedMinor
        ? `Lesson cancelled. ${formatMinor(result.creditReturnedMinor, preview.currency)} returned to your credit.`
        : 'Lesson cancelled.';
    }
    if (loaded.kind !== 'move' || !selected) return undefined;
    await confirmFamilyReschedule(orgId, familyId, enrollmentId, {
      occurrenceKey,
      startAt: selected,
      operationKey: key,
      expectedUsesAllowance: loaded.preview?.usesAllowance ?? false,
    });
    return `Lesson moved to ${lessonMoment(selected)}.`;
  }

  function select(startAt: string | undefined, outside = false) {
    setSelected(startAt);
    setOutsideHours(outside);
    setKey(operationKey('reschedule'));
    setFailure('');
  }

  async function pickOwnTime(date: Date) {
    setPicking(false);
    if (!change) return;
    const startAt = date.toISOString();
    select(undefined);
    setChecking(true);
    try {
      const { enrollmentId, occurrenceKey } = change.lesson;
      const result = await checkTutorReschedule(
        orgId,
        enrollmentId,
        occurrenceKey,
        startAt,
      );
      if (result.refusal) setFailure(result.refusal);
      else select(startAt, result.outsideAvailability);
    } catch (error) {
      setFailure(errorText(error, 'Could not check this time. Try again.'));
    } finally {
      setChecking(false);
    }
  }

  async function confirm() {
    if (!change || saving) return;
    setSaving(true);
    setFailure('');
    try {
      const message = await save(change);
      if (message) {
        setLoaded({ kind: 'done', message });
        // The change is saved; a failed refresh must not read as a failed change.
        void onChanged().catch(() => undefined);
      }
    } catch (error) {
      setFailure(errorText(error, 'That did not work. Try again.'));
    } finally {
      setSaving(false);
    }
  }

  const mode = change?.mode;
  const tutor = change?.lesson.role === 'tutor';
  const tutorMoved = !tutor && Boolean(change?.lesson.freeAfterTutorMove);
  const title =
    mode === 'cancel'
      ? 'Cancel this lesson?'
      : mode === 'makeup'
        ? 'Choose a make-up time'
        : tutorMoved
          ? 'Pick another time'
          : 'Reschedule this lesson';
  const keep =
    loaded.kind === 'done'
      ? 'Done'
      : mode === 'cancel'
        ? 'Keep lesson'
        : mode === 'makeup'
          ? 'Not now'
          : tutorMoved
            ? 'Keep this time'
            : 'Keep original time';
  const reasonLabel = tutor ? 'Reason for the family' : 'Reason (optional)';
  const terms = change && loaded.kind === 'move' ? moveTerms(loaded, change) : null;
  const confirmable =
    loaded.kind === 'cancel' ||
    (loaded.kind === 'move' && (tutor || loaded.options.length > 0));
  const confirmDisabled =
    saving ||
    checking ||
    (loaded.kind === 'move' && !selected) ||
    (tutor && reason.trim().length < REASON_MIN);

  return (
    <NativeSheet
      fullScreen
      visible={change !== null}
      dismissible={!saving}
      onClose={onClose}
      testID="lesson-change-sheet"
    >
      <SheetHeader
        title={title}
        onClose={onClose}
        buttonDisabled={saving}
        colors={colors}
      />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 12 }}
      >
        {change ? (
          <Text style={s.muted}>
            {[
              change.lesson.classroomTitle,
              change.lesson.learnerName,
              lessonMoment(change.lesson.startAt),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        ) : null}

        {loaded.kind === 'loading' ? (
          <ActivityIndicator accessibilityLabel="Checking this lesson" />
        ) : null}
        {loaded.kind === 'error' ? (
          <Text accessibilityRole="alert" style={s.error}>
            {loaded.message}
          </Text>
        ) : null}
        {loaded.kind === 'done' ? (
          <Text accessibilityLiveRegion="polite" style={s.body}>
            {loaded.message}
          </Text>
        ) : null}

        {loaded.kind === 'cancel' ? (
          <>
            {loaded.preview?.billable ? (
              <View style={s.warningNote}>
                <Text style={s.body}>{cancelTerms(loaded.preview)}</Text>
              </View>
            ) : (
              <Text style={s.body}>{cancelTerms(loaded.preview)}</Text>
            )}
            {loaded.preview?.monthlyOffer ? (
              <View style={s.warningNote}>
                <Text style={s.body}>
                  {OFFER_COPY.monthlyWarning(loaded.preview.monthlyOffer)}
                </Text>
              </View>
            ) : null}
          </>
        ) : null}

        {loaded.kind === 'move' ? (
          <>
            {terms ? <Text style={s.body}>{terms}</Text> : null}
            {loaded.options.length ? (
              <LessonTimePicker
                times={loaded.options}
                selected={selected}
                onSelect={(startAt) => select(startAt)}
                disabled={saving}
                colors={colors}
              />
            ) : null}
            {tutor ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ disabled: saving || checking }}
                disabled={saving || checking}
                onPress={() => setPicking(true)}
                style={s.secondaryButton}
              >
                <Text style={s.secondaryButtonText}>
                  {checking ? 'Checking this time…' : 'Pick another time'}
                </Text>
              </TouchableOpacity>
            ) : null}
            {selected ? (
              <Text accessibilityLiveRegion="polite" style={s.body}>
                New time: {lessonMoment(selected)}
              </Text>
            ) : null}
            {selected && outsideHours ? (
              <View style={s.warningNote}>
                <Text style={s.body}>{LESSON_CHANGE_COPY.tutorOutsideHours}</Text>
              </View>
            ) : null}
            {selected && tutor ? (
              <Text style={s.muted}>{LESSON_CHANGE_COPY.tutorFamilyChoice}</Text>
            ) : null}
          </>
        ) : null}

        {loaded.kind === 'cancel' || (tutor && loaded.kind === 'move') ? (
          <View style={{ gap: 6 }}>
            <Text style={s.body}>{reasonLabel}</Text>
            <TextInput
              accessibilityLabel={reasonLabel}
              accessibilityHint={LESSON_CHANGE_COPY.familyReasonNote}
              value={reason}
              onChangeText={setReason}
              editable={!saving}
              multiline
              maxLength={LESSON_REASON_MAX}
              placeholder={
                !tutor
                  ? LESSON_CHANGE_COPY.familyReasonPlaceholder
                  : mode === 'cancel'
                    ? 'For example: I’m unwell'
                    : 'For example: a conference'
              }
              placeholderTextColor={colors.textFaint}
              style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
            />
            <Text style={s.muted}>{LESSON_CHANGE_COPY.familyReasonNote}</Text>
          </View>
        ) : null}

        {failure ? (
          <Text accessibilityRole="alert" style={s.error}>
            {failure}
          </Text>
        ) : null}

        {confirmable ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: confirmDisabled }}
            disabled={confirmDisabled}
            onPress={() => void confirm()}
            style={[s.button, confirmDisabled && s.disabled]}
          >
            <Text style={s.buttonText}>
              {mode === 'cancel' ? 'Cancel lesson' : 'Confirm new time'}
            </Text>
          </TouchableOpacity>
        ) : null}
        {loaded.kind === 'cancel' && onMoveInstead ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: saving }}
            disabled={saving}
            onPress={onMoveInstead}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Move instead</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled: saving }}
          disabled={saving}
          onPress={onClose}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>{keep}</Text>
        </TouchableOpacity>
        <ScheduleDateTimePicker
          visible={picking}
          title="Pick a time"
          initialDate={change ? new Date(change.lesson.startAt) : undefined}
          minimumDate={new Date()}
          onCancel={() => setPicking(false)}
          onConfirm={(date) => void pickOwnTime(date)}
        />
      </ScrollView>
    </NativeSheet>
  );
}
