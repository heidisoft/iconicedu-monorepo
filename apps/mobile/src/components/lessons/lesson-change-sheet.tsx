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
import {
  confirmFamilyLessonSkip,
  confirmFamilyReschedule,
  fetchFamilyRescheduleOptions,
  previewFamilyLessonSkip,
  previewFamilyMove,
} from '@/lib/api/billing';
import { formatMinor, operationKey } from '@/lib/billing/billing-format';
import { lessonMoment, lessonTime, timesByDay } from '@/lib/billing/lesson-times';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import type { AppColors } from '@/lib/theme';

export type ChangeableLesson = Pick<
  MyLessonVM,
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
  | { kind: 'cancel'; preview: FamilySkipPreviewVM }
  | {
      kind: 'move';
      options: Array<{ startAt: string; endAt: string }>;
      /** Absent for a make-up, which has no terms of its own. */
      preview?: FamilyMovePreviewVM;
    }
  | { kind: 'done'; message: string };

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

async function load(orgId: string, { mode, lesson }: LessonChange): Promise<Loaded> {
  const target = [
    orgId,
    lesson.familyId,
    lesson.enrollmentId,
    lesson.occurrenceKey,
  ] as const;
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

function cancelTerms(preview: FamilySkipPreviewVM) {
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
  if (preview?.allowed === false) return LATE_CANCEL_ALLOWANCE_COPY.moveRefused;
  if (!options.length) return LESSON_CHANGE_COPY.noTimes;
  if (preview?.usesAllowance) return LATE_CANCEL_ALLOWANCE_COPY.moveUses;
  if (mode === 'makeup') return null;
  return lesson.freeAfterTutorMove
    ? LESSON_CHANGE_COPY.familyRepickTerms
    : LESSON_CHANGE_COPY.familyMoveTerms;
}

/**
 * Cancel or move one of the family's lessons, after showing what it means. Cancelling
 * can say why, which the classroom sees (ADR-041).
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

  useEffect(() => {
    if (!change) return;
    let live = true;
    setLoaded({ kind: 'loading' });
    setSelected(undefined);
    setKey(operationKey('skip'));
    setReason('');
    setFailure('');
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
    if (loaded.kind === 'cancel') {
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
  const tutorMoved = Boolean(change?.lesson.freeAfterTutorMove);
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
  const terms = change && loaded.kind === 'move' ? moveTerms(loaded, change) : null;
  const confirmable =
    loaded.kind === 'cancel' || (loaded.kind === 'move' && loaded.options.length > 0);
  const confirmDisabled = saving || (loaded.kind === 'move' && !selected);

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
            {loaded.preview.billable ? (
              <View style={s.warningNote}>
                <Text style={s.body}>{cancelTerms(loaded.preview)}</Text>
              </View>
            ) : (
              <Text style={s.body}>{cancelTerms(loaded.preview)}</Text>
            )}
            {loaded.preview.monthlyOffer ? (
              <View style={s.warningNote}>
                <Text style={s.body}>
                  {OFFER_COPY.monthlyWarning(loaded.preview.monthlyOffer)}
                </Text>
              </View>
            ) : null}
            <View style={{ gap: 6 }}>
              <Text style={s.body}>Reason (optional)</Text>
              <TextInput
                accessibilityLabel="Reason (optional)"
                accessibilityHint={LESSON_CHANGE_COPY.familyReasonNote}
                value={reason}
                onChangeText={setReason}
                editable={!saving}
                multiline
                maxLength={LESSON_REASON_MAX}
                placeholder={LESSON_CHANGE_COPY.familyReasonPlaceholder}
                placeholderTextColor={colors.textFaint}
                style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]}
              />
              <Text style={s.muted}>{LESSON_CHANGE_COPY.familyReasonNote}</Text>
            </View>
          </>
        ) : null}

        {loaded.kind === 'move' ? (
          <>
            {terms ? <Text style={s.body}>{terms}</Text> : null}
            {timesByDay(loaded.options).map(([day, options]) => (
              <View key={day} style={{ gap: 6 }}>
                <Text style={s.muted}>{day}</Text>
                <View style={s.chips}>
                  {options.map(({ startAt }) => {
                    const active = startAt === selected;
                    return (
                      <TouchableOpacity
                        key={startAt}
                        accessibilityRole="button"
                        accessibilityLabel={lessonMoment(startAt)}
                        accessibilityState={{ selected: active, disabled: saving }}
                        disabled={saving}
                        onPress={() => {
                          setSelected(startAt);
                          setKey(operationKey('reschedule'));
                        }}
                        style={[s.chip, active && s.chipSelected]}
                      >
                        <Text style={s.chipText}>{lessonTime(startAt)}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
            {selected ? (
              <Text style={s.body}>New time: {lessonMoment(selected)}</Text>
            ) : null}
          </>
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
      </ScrollView>
    </NativeSheet>
  );
}
