'use client';

import { ADMIN_SURFACE_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { cn } from '@iconicedu/ui-web/lib/utils';
import { ADMIN_TABLE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import { useState, useId, type FormEvent } from 'react';
import { CalendarCog } from 'lucide-react';
import type {
  EnrollmentChangeInput,
  EnrollmentChangeKind,
  EnrollmentChangePreviewVM,
  LessonAdjustmentsVM,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  LookupSelect,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { EnrollmentField, type ClassStudent } from './enrollment-field';
import { StaffExtraLessonForm } from './staff-extra-lesson-form';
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
  // ADR-035: recorded when staff move the family's currency; not offered here.
  billing_currency: 'Bill in the family’s new currency',
  // ADR-043: recorded under Grade changes.
  grade: 'New grade',
};
const OFFERED_KINDS = Object.entries(CHANGE_KINDS).filter(
  ([kind]) => kind !== 'billing_currency' && kind !== 'grade',
);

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
 * attendance, book a make-up or an extra lesson (ADR-025); and change a classroom's tutor, time,
 * subject, pause, withdrawal or billing family from a date, after a preview
 * of the affected lessons, amounts, credit movements and slot release date.
 * Billing applies each change (TASK-015); pending adjustments are listed.
 */
export function LessonChangesPanel({
  ops,
  students,
  onChanged,
}: {
  ops: BillingOperationsApi;
  /** The class these forms were opened from; without it staff pick any enrollment. */
  students?: ClassStudent[];
  /** A change was saved, so what the page shows of the class may be out of date. */
  onChanged?: () => void;
}) {
  const fid = useId();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(ops);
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
      const cancelled = await run(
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
      if (cancelled) onChanged?.();
      return;
    }
    if (lessonAction === 'make_up') {
      const booked = await run(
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
      if (booked) onChanged?.();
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
      endClassPay: new FormData(form).get('endClassPay') === 'on' || undefined,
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
    if (applied) {
      setPreview({ ...preview, result: applied.preview });
      onChanged?.();
    }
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
      {students ? (
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CalendarCog className="size-4 text-muted-foreground" aria-hidden />
            <h3 id="lesson-changes-heading" className="text-sm font-semibold">
              Class changes
            </h3>
          </div>
          <p className="text-sm text-muted-foreground">
            Change one lesson, or the class from a date. The family’s credit and bills
            follow.
          </p>
        </div>
      ) : (
        <h2
          id="lesson-changes-heading"
          className="text-base font-semibold tracking-tight"
        >
          Lesson and classroom changes
        </h2>
      )}
      <ActionStatus error={error} notice={notice} />

      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Change one lesson</h3>
        <form
          aria-label="Change one lesson"
          className={adminFieldRowClass}
          onSubmit={(e) => void changeLesson(e)}
        >
          <EnrollmentField
            id={`${fid}-changeLesson-enrollmentId`}
            students={students}
            lookups={lookups}
          />
          <AdminField
            id={`${fid}-changeLesson-lessonStart`}
            label="Lesson start (as booked, your time)"
            required
          >
            <Input
              id={`${fid}-changeLesson-lessonStart`}
              type="datetime-local"
              name="lessonStart"
              required
            />
          </AdminField>
          <AdminField id={`${fid}-changeLesson-lessonAction`} label="What happened">
            <AdminNativeSelect
              id={`${fid}-changeLesson-lessonAction`}
              name="lessonAction"
              value={lessonAction}
              onChange={(e) => setLessonAction(e.target.value as LessonAction)}
            >
              {Object.entries(LESSON_ACTIONS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          {lessonAction === 'completed' && (
            <AdminField
              id={`${fid}-changeLesson-verifiedMinutes`}
              label="Minutes taught (if short)"
            >
              <Input
                id={`${fid}-changeLesson-verifiedMinutes`}
                type="number"
                name="verifiedMinutes"
                min={1}
                max={600}
              />
            </AdminField>
          )}
          {lessonAction === 'make_up' && (
            <>
              <AdminField
                id={`${fid}-changeLesson-makeUpStart`}
                label="Make-up starts"
                required
              >
                <Input
                  id={`${fid}-changeLesson-makeUpStart`}
                  type="datetime-local"
                  name="makeUpStart"
                  required
                />
              </AdminField>
              <AdminField
                id={`${fid}-changeLesson-makeUpEnd`}
                label="Make-up ends"
                required
              >
                <Input
                  id={`${fid}-changeLesson-makeUpEnd`}
                  type="datetime-local"
                  name="makeUpEnd"
                  required
                />
              </AdminField>
            </>
          )}
          <AdminField id={`${fid}-changeLesson-reason`} label="Reason" required>
            <Input
              id={`${fid}-changeLesson-reason`}
              name="reason"
              required
              minLength={3}
              maxLength={1000}
            />
          </AdminField>
          <AdminSubmitButton pending={busy} variant="outline">
            Record lesson change
          </AdminSubmitButton>
        </form>
      </div>

      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Book an extra lesson</h3>
        <StaffExtraLessonForm
          ops={ops}
          students={students}
          lookups={lookups}
          onBooked={onChanged}
          busy={busy}
          run={run}
        />
      </div>

      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Change the classroom from a date</h3>
        <form
          aria-label="Change the classroom from a date"
          className={adminFieldRowClass}
          onSubmit={(e) => void previewChange(e)}
        >
          <EnrollmentField
            id={`${fid}-previewChange-enrollmentId`}
            students={students}
            lookups={lookups}
          />
          <AdminField id={`${fid}-previewChange-kind`} label="Change">
            <AdminNativeSelect
              id={`${fid}-previewChange-kind`}
              name="kind"
              value={changeKind}
              onChange={(e) => {
                setChangeKind(e.target.value as EnrollmentChangeKind);
                setPreview(undefined);
              }}
            >
              {OFFERED_KINDS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          <AdminField id={`${fid}-previewChange-effectiveFrom`} label="From" required>
            <Input
              id={`${fid}-previewChange-effectiveFrom`}
              type="date"
              name="effectiveFrom"
              required
            />
          </AdminField>
          {changeKind === 'tutor' && (
            <LookupSelect
              id={`${fid}-previewChange-tutorProfileId`}
              name="tutorProfileId"
              label="New tutor"
              required
              options={lookupOptions.tutors(lookups)}
            />
          )}
          {changeKind === 'subject' && (
            <LookupSelect
              id={`${fid}-previewChange-subjectId`}
              name="subjectId"
              label="New subject"
              required
              options={lookupOptions.subjects(lookups)}
            />
          )}
          {(changeKind === 'tutor' || changeKind === 'subject') && (
            <AdminToggleField
              id={`${fid}-previewChange-applyNewRate`}
              label="Use the new price (otherwise the family keeps paying what they pay now)"
            >
              <AdminNativeCheckbox
                id={`${fid}-previewChange-applyNewRate`}
                name="applyNewRate"
              />
            </AdminToggleField>
          )}
          {changeKind === 'tutor' && (
            <AdminToggleField
              id={`${fid}-previewChange-endClassPay`}
              label="Pay the new tutor their usual rate (ends any tutor pay set for this class)"
            >
              <AdminNativeCheckbox
                id={`${fid}-previewChange-endClassPay`}
                name="endClassPay"
                defaultChecked
              />
            </AdminToggleField>
          )}
          {changeKind === 'time' && (
            <>
              <AdminField
                id={`${fid}-previewChange-newStart`}
                label="First new lesson starts"
                required
              >
                <Input
                  id={`${fid}-previewChange-newStart`}
                  type="datetime-local"
                  name="newStart"
                  required
                />
              </AdminField>
              <AdminField
                id={`${fid}-previewChange-newEnd`}
                label="First new lesson ends"
                required
              >
                <Input
                  id={`${fid}-previewChange-newEnd`}
                  type="datetime-local"
                  name="newEnd"
                  required
                />
              </AdminField>
            </>
          )}
          {changeKind === 'pause' && (
            <AdminField
              id={`${fid}-previewChange-resumeOn`}
              label="Lessons resume on"
              required
            >
              <Input
                id={`${fid}-previewChange-resumeOn`}
                type="date"
                name="resumeOn"
                required
              />
            </AdminField>
          )}
          {changeKind === 'withdrawal' && (
            <AdminField id={`${fid}-previewChange-creditChoice`} label="Unused credit">
              <AdminNativeSelect
                id={`${fid}-previewChange-creditChoice`}
                name="creditChoice"
              >
                <option value="keep">Keep for the family’s other classes</option>
                <option value="refund">Refund it</option>
              </AdminNativeSelect>
            </AdminField>
          )}
          {changeKind === 'billing_family' && (
            <LookupSelect
              id={`${fid}-previewChange-billingFamilyId`}
              name="billingFamilyId"
              label="New billing family"
              required
              options={lookupOptions.families(lookups)}
            />
          )}
          <AdminSubmitButton pending={busy} variant="outline">
            Preview change
          </AdminSubmitButton>
        </form>

        {result && preview && (
          <div
            className="space-y-2 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5"
            aria-label="Change preview"
          >
            <p>
              {result.classroomTitle ?? 'Classroom'}: {CHANGE_KINDS[result.kind]} from{' '}
              {result.effectiveFrom}. Earlier lessons keep their tutor, time and price.
            </p>
            {result.lessons.length > 0 && (
              <table className={cn(ADMIN_TABLE_CLASS, 'text-sm')}>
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
            {typeof result.agreedHourlyMinor === 'number' && (
              <p className="text-sm">
                The family pays{' '}
                {formatMinor(
                  result.agreedHourlyMinor,
                  result.newCurrency ?? result.currency,
                )}{' '}
                an hour from {result.effectiveFrom}.
              </p>
            )}
            {result.classPay && (
              <p className="text-sm">
                This class pays its tutor{' '}
                {formatMinor(result.classPay.amountMinor, result.classPay.currency)} a
                lesson, which isn’t their usual rate.{' '}
                {preview.input.endClassPay
                  ? 'That ends, and the new tutor gets their own rate.'
                  : 'The new tutor will be paid this too.'}
              </p>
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
            {result.students && (
              <p className="text-sm">
                This changes the class for all {result.students} students. Each family is
                told.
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
              <AdminFormStatus error={REFUSALS[result.refusal]} />
            ) : (
              <form
                className={adminFieldRowClass}
                onSubmit={(e) => void confirmChange(e)}
              >
                <AdminField
                  id={`${fid}-confirmChange-reason`}
                  label="Reason for the change"
                  required
                >
                  <Input
                    id={`${fid}-confirmChange-reason`}
                    name="reason"
                    required
                    minLength={3}
                    maxLength={1000}
                  />
                </AdminField>
                <AdminSubmitButton pending={busy}>Confirm change</AdminSubmitButton>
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

      {/* Adjustments are the whole academy's, so a class page leaves them out. */}
      {students ? null : (
        <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
          <h3 className="text-sm font-semibold">Billing adjustments</h3>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void loadAdjustments()}
          >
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
                      {formatMinor(item.currentMinor, item.currency)}. Corrected on the
                      next bill.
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
      )}
    </section>
  );
}
