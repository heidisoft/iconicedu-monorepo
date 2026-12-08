'use client';

import { useState, type FormEvent } from 'react';
import type {
  EnrollmentChangeInput,
  EnrollmentChangeKind,
  EnrollmentChangePreviewVM,
  LessonAdjustmentsVM,
} from '@iconicedu/shared-types';
import { Button, Input, Label } from '@iconicedu/ui-web';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

const LESSON_ACTIONS = {
  cancel_family: 'Cancelled by the family',
  cancel_tutor: 'Cancelled by the tutor',
  no_show: 'Learner did not attend (no-show)',
  completed: 'Lesson happened (completed)',
  tutor_absent: 'Tutor did not attend',
  make_up: 'Schedule a make-up',
} as const;
type LessonAction = keyof typeof LESSON_ACTIONS;

const CHANGE_KINDS: Record<EnrollmentChangeKind, string> = {
  tutor: 'Change tutor',
  time: 'Change weekly time',
  subject: 'Change subject',
  pause: 'Pause lessons',
  resume: 'Resume a pause early',
  withdrawal: 'Withdraw from the class',
  billing_family: 'Bill another family',
};

const REFUSALS: Record<NonNullable<EnrollmentChangePreviewVM['refusal']>, string> = {
  effective_date_past: 'The date has passed. Choose today or later.',
  classroom_not_active: 'Only an active weekly classroom can change.',
  no_change: 'The classroom already has that on that date.',
  missing_detail: 'Fill in the details this change needs.',
  schedule_conflict: 'The tutor or learner is busy at some of the new times.',
  no_lessons_affected: 'No lessons fall on or after that date.',
  not_paused: 'This classroom has no pause to end.',
  no_rate: 'There is no rate for that tutor or subject yet.',
};

const CANCELLATION_LABELS = {
  family_on_time: 'on time (before the cutoff)',
  family_late: 'late (after the cutoff)',
  tutor: 'by the tutor',
} as const;

function field(form: HTMLFormElement, name: string) {
  return String(new FormData(form).get(name) ?? '').trim();
}

function isoOf(local: string) {
  return local ? new Date(local).toISOString() : '';
}

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : '—';
}

/**
 * Staff lesson and classroom changes (TASK-014–016): cancel a lesson, correct
 * attendance or book a make-up; and change a classroom's tutor, time,
 * subject, pause, withdrawal or billing family from a date, after a preview
 * of the affected lessons, amounts, credit movements and slot release date.
 * Billing applies each change (TASK-015); pending adjustments are listed.
 */
export function LessonChangesPanel({ ops }: { ops: BillingOperationsApi }) {
  const { busy, error, notice, run } = useStaffAction();
  const [lessonAction, setLessonAction] = useState<LessonAction>('cancel_family');
  const [changeKind, setChangeKind] = useState<EnrollmentChangeKind>('tutor');
  const [preview, setPreview] = useState<{
    enrollmentId: string;
    input: EnrollmentChangeInput;
    result: EnrollmentChangePreviewVM;
  }>();
  const [adjustments, setAdjustments] = useState<LessonAdjustmentsVM>();

  async function changeLesson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const enrollmentId = field(form, 'enrollmentId');
    const occurrenceKey = isoOf(field(form, 'lessonStart'));
    const reason = field(form, 'reason');
    if (lessonAction === 'cancel_family' || lessonAction === 'cancel_tutor') {
      await run(
        () =>
          ops.cancelLesson(enrollmentId, {
            occurrenceKey,
            cancelledBy: lessonAction === 'cancel_tutor' ? 'tutor' : 'family',
            reason,
            operationKey: operationKey('cancel'),
          }),
        {
          fallback: 'Could not cancel the lesson.',
          done: (result) =>
            `Lesson cancelled ${CANCELLATION_LABELS[result.cancellation ?? 'tutor']}. ${
              result.billable
                ? 'It is charged under the booking’s late-cancellation policy.'
                : 'It is not charged; any reserved credit is back with the family.'
            }`,
        },
      );
      return;
    }
    if (lessonAction === 'make_up') {
      await run(
        () =>
          ops.scheduleMakeUp(enrollmentId, {
            occurrenceKey,
            startAt: isoOf(field(form, 'makeUpStart')),
            endAt: isoOf(field(form, 'makeUpEnd')),
            reason,
            operationKey: operationKey('makeup'),
          }),
        {
          fallback: 'Could not schedule the make-up.',
          done: (result) =>
            `Make-up booked for ${when(result.replacementStartAt)}. It replaces the original lesson and is charged once.`,
        },
      );
      return;
    }
    const minutes = field(form, 'verifiedMinutes');
    await run(
      () =>
        ops.correctAttendance(enrollmentId, {
          occurrenceKey,
          correction: lessonAction,
          verifiedMinutes: minutes ? Number(minutes) : undefined,
          reason,
        }),
      {
        fallback: 'Could not correct the attendance.',
        done: 'Attendance corrected. Billing applies it after the one-minute undo window.',
      },
    );
  }

  function changeInput(form: HTMLFormElement): EnrollmentChangeInput {
    const optional = (name: string) => field(form, name) || undefined;
    return {
      kind: changeKind,
      effectiveFrom: field(form, 'effectiveFrom'),
      tutorProfileId: optional('tutorProfileId'),
      subjectId: optional('subjectId'),
      billingFamilyId: optional('billingFamilyId'),
      applyNewRate: new FormData(form).get('applyNewRate') === 'on' || undefined,
      newStartAt: optional('newStart') && isoOf(field(form, 'newStart')),
      newEndAt: optional('newEnd') && isoOf(field(form, 'newEnd')),
      resumeOn: optional('resumeOn'),
      creditChoice:
        (optional('creditChoice') as 'refund' | 'keep' | undefined) ?? undefined,
    };
  }

  async function previewChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const enrollmentId = field(form, 'enrollmentId');
    const input = Object.fromEntries(
      Object.entries(changeInput(form)).filter(([, value]) => value !== undefined),
    ) as unknown as EnrollmentChangeInput;
    const result = await run(() => ops.previewEnrollmentChange(enrollmentId, input), {
      fallback: 'Could not preview the change.',
    });
    setPreview(result ? { enrollmentId, input, result } : undefined);
  }

  async function confirmChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const reason = field(event.currentTarget, 'reason');
    const applied = await run(
      () =>
        ops.applyEnrollmentChange(preview.enrollmentId, {
          ...preview.input,
          reason,
          operationKey: operationKey('classroom-change'),
        }),
      {
        fallback: 'Could not apply the change.',
        done: (result) =>
          `${CHANGE_KINDS[preview.input.kind]} applied from ${preview.input.effectiveFrom}. The family has been told.${
            result.refundRequestId ? ' A refund of unused credit has started.' : ''
          }`,
      },
    );
    if (applied) setPreview({ ...preview, result: applied.preview });
  }

  async function loadAdjustments() {
    const result = await run(() => ops.lessonAdjustments(), {
      fallback: 'Could not load adjustments.',
    });
    if (result) setAdjustments(result);
  }

  const result = preview?.result;
  return (
    <section aria-labelledby="lesson-changes-heading" className="space-y-6">
      <h2 id="lesson-changes-heading" className="text-lg font-semibold">
        Lesson and classroom changes
      </h2>
      <ActionStatus error={error} notice={notice} />

      <div className="space-y-3">
        <h3 className="font-medium">Change one lesson</h3>
        <form
          aria-label="Change one lesson"
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => void changeLesson(e)}
        >
          <Label className="grid gap-2">
            Enrollment ID
            <Input name="enrollmentId" required />
          </Label>
          <Label className="grid gap-2">
            Lesson start (as booked, your time)
            <Input type="datetime-local" name="lessonStart" required />
          </Label>
          <Label className="grid gap-2">
            What happened
            <select
              name="lessonAction"
              className="h-9 rounded-md border bg-background px-2"
              value={lessonAction}
              onChange={(e) => setLessonAction(e.target.value as LessonAction)}
            >
              {Object.entries(LESSON_ACTIONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Label>
          {lessonAction === 'completed' && (
            <Label className="grid gap-2">
              Minutes taught (if short)
              <Input type="number" name="verifiedMinutes" min={1} max={600} />
            </Label>
          )}
          {lessonAction === 'make_up' && (
            <>
              <Label className="grid gap-2">
                Make-up starts
                <Input type="datetime-local" name="makeUpStart" required />
              </Label>
              <Label className="grid gap-2">
                Make-up ends
                <Input type="datetime-local" name="makeUpEnd" required />
              </Label>
            </>
          )}
          <Label className="grid gap-2">
            Reason
            <Input name="reason" required minLength={3} maxLength={1000} />
          </Label>
          <Button type="submit" variant="outline" disabled={busy}>
            Record lesson change
          </Button>
        </form>
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Change the classroom from a date</h3>
        <form
          aria-label="Change the classroom from a date"
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => void previewChange(e)}
        >
          <Label className="grid gap-2">
            Enrollment ID
            <Input name="enrollmentId" required />
          </Label>
          <Label className="grid gap-2">
            Change
            <select
              name="kind"
              className="h-9 rounded-md border bg-background px-2"
              value={changeKind}
              onChange={(e) => {
                setChangeKind(e.target.value as EnrollmentChangeKind);
                setPreview(undefined);
              }}
            >
              {Object.entries(CHANGE_KINDS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Label>
          <Label className="grid gap-2">
            From
            <Input type="date" name="effectiveFrom" required />
          </Label>
          {changeKind === 'tutor' && (
            <Label className="grid gap-2">
              New tutor profile ID
              <Input name="tutorProfileId" required />
            </Label>
          )}
          {changeKind === 'subject' && (
            <Label className="grid gap-2">
              New subject ID
              <Input name="subjectId" required />
            </Label>
          )}
          {(changeKind === 'tutor' || changeKind === 'subject') && (
            <Label className="flex items-center gap-2">
              <input type="checkbox" name="applyNewRate" />
              Use the new rate (otherwise the classroom keeps its rate)
            </Label>
          )}
          {changeKind === 'time' && (
            <>
              <Label className="grid gap-2">
                First new lesson starts
                <Input type="datetime-local" name="newStart" required />
              </Label>
              <Label className="grid gap-2">
                First new lesson ends
                <Input type="datetime-local" name="newEnd" required />
              </Label>
            </>
          )}
          {changeKind === 'pause' && (
            <Label className="grid gap-2">
              Lessons resume on
              <Input type="date" name="resumeOn" required />
            </Label>
          )}
          {changeKind === 'withdrawal' && (
            <Label className="grid gap-2">
              Unused credit
              <select
                name="creditChoice"
                className="h-9 rounded-md border bg-background px-2"
              >
                <option value="keep">Keep for the family’s other classes</option>
                <option value="refund">Refund it</option>
              </select>
            </Label>
          )}
          {changeKind === 'billing_family' && (
            <Label className="grid gap-2">
              New billing family ID
              <Input name="billingFamilyId" required />
            </Label>
          )}
          <Button type="submit" variant="outline" disabled={busy}>
            Preview change
          </Button>
        </form>

        {result && preview && (
          <div className="space-y-2 rounded-md border p-3" aria-label="Change preview">
            <p>
              {result.classroomTitle ?? 'Classroom'}: {CHANGE_KINDS[result.kind]} from{' '}
              {result.effectiveFrom}. Earlier lessons keep their tutor, time and price.
            </p>
            {result.lessons.length > 0 && (
              <table className="text-sm">
                <thead>
                  <tr>
                    <th className="pr-4 text-left">Lesson</th>
                    <th className="pr-4 text-left">After the change</th>
                    <th className="pr-4 text-left">Price</th>
                    <th className="text-left">Credit reserved</th>
                  </tr>
                </thead>
                <tbody>
                  {result.lessons.map((lesson) => (
                    <tr key={lesson.occurrenceKey}>
                      <td className="pr-4">{when(lesson.startAt)}</td>
                      <td className="pr-4">
                        {lesson.newStartAt ? when(lesson.newStartAt) : 'No lesson'}
                      </td>
                      <td className="pr-4">
                        {lesson.currentPriceMinor === null
                          ? '—'
                          : lesson.newPriceMinor !== lesson.currentPriceMinor
                            ? `${formatMinor(lesson.currentPriceMinor, result.currency)} → ${formatMinor(lesson.newPriceMinor ?? 0, result.currency)}`
                            : formatMinor(lesson.currentPriceMinor, result.currency)}
                      </td>
                      <td>{formatMinor(lesson.reservedMinor, result.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {result.releasedCreditMinor > 0 && (
              <p className="text-sm">
                {formatMinor(result.releasedCreditMinor, result.currency)} of reserved
                credit
                {result.kind === 'time'
                  ? ' moves to the lessons at the new time.'
                  : ' goes back to the family’s available credit. Nothing is refunded to the card.'}
              </p>
            )}
            {result.kind === 'withdrawal' && (
              <p className="text-sm">
                Refundable unused credit:{' '}
                {formatMinor(result.refundableCreditMinor, result.currency)}.
              </p>
            )}
            {result.slotReleasedOn && (
              <p className="text-sm">
                The weekly slot is free for other families from {result.slotReleasedOn}.
              </p>
            )}
            {result.conflicts.length > 0 && (
              <ul className="text-sm text-destructive">
                {result.conflicts.map((conflict) => (
                  <li key={conflict.startAt}>Busy: {when(conflict.startAt)}</li>
                ))}
              </ul>
            )}
            {result.refusal ? (
              <p role="alert" className="text-sm text-destructive">
                {REFUSALS[result.refusal]}
              </p>
            ) : (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => void confirmChange(e)}
              >
                <Label className="grid gap-2">
                  Reason for the change
                  <Input name="reason" required minLength={3} maxLength={1000} />
                </Label>
                <Button type="submit" disabled={busy}>
                  Confirm change
                </Button>
              </form>
            )}
            {result.history.length > 0 && (
              <ul className="text-sm text-muted-foreground">
                {result.history.map((change) => (
                  <li key={change.changeId}>
                    {change.effectiveFrom}: {CHANGE_KINDS[change.kind]} ({change.reason})
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Billing adjustments</h3>
        <Button variant="outline" disabled={busy} onClick={() => void loadAdjustments()}>
          Show pending and failed adjustments
        </Button>
        {adjustments && (
          <div className="space-y-2 text-sm">
            {adjustments.pending.length === 0 && adjustments.failed.length === 0 && (
              <p>No adjustments are waiting.</p>
            )}
            {adjustments.pending.length > 0 && (
              <ul aria-label="Pending adjustments">
                {adjustments.pending.map((item) => (
                  <li key={`${item.documentId}:${item.occurrenceKey}`}>
                    Lesson {when(item.occurrenceKey)} on bill{' '}
                    {item.documentNumber ?? item.documentId}: billed{' '}
                    {formatMinor(item.billedMinor, item.currency)}, now{' '}
                    {formatMinor(item.currentMinor, item.currency)}. Corrected on the next
                    bill.
                  </li>
                ))}
              </ul>
            )}
            {adjustments.failed.length > 0 && (
              <ul aria-label="Failed adjustments" className="text-destructive">
                {adjustments.failed.map((item) => (
                  <li key={`${item.enrollmentId}:${item.occurrenceKey}`}>
                    Lesson {when(item.occurrenceKey)} ({item.enrollmentId}) failed{' '}
                    {item.attempts} time(s): {item.lastError ?? 'unknown error'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
