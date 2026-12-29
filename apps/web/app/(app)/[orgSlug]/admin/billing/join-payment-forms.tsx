'use client';

import { useId, useState, type FormEvent } from 'react';
import { Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminNativeSelect,
  AdminSubmitButton,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import { ADMIN_SURFACE_CLASS } from '@iconicedu/web/components/admin/admin-table';
import {
  LookupSelect,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { EnrollmentField, type ClassStudent } from './enrollment-field';
import { ActionStatus, useStaffAction } from './use-staff-action';

export type JoinPaymentOps = Pick<
  BillingOperationsApi,
  'overrideLesson' | 'overrideAllowance' | 'lookups'
>;

const ALLOWANCE_SOURCE: Record<ClassStudent['allowance']['source'], string> = {
  class: 'set for this class',
  family: 'set for this family',
  academy: 'the academy’s usual allowance',
};

/** A class already knows its students, so nothing needs looking up. */
const NO_LOOKUPS = {};

const weeksText = (weeks: number) => (weeks === 1 ? '1 week' : `${weeks} weeks`);

function field(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? '').trim();
}

/**
 * TASK-032: let one uncovered lesson through, and change how long unpaid lessons are
 * allowed. `students` limits both to one class; without it staff pick any enrollment.
 */
export function JoinPaymentForms({
  ops,
  students,
  onSaved,
}: {
  ops: JoinPaymentOps;
  students?: ClassStudent[];
  onSaved?: () => void;
}) {
  const fid = useId();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(students ? NO_LOOKUPS : ops);
  const [allowanceTarget, setAllowanceTarget] = useState<'enrollment' | 'family'>(
    'enrollment',
  );
  const [allowanceFor, setAllowanceFor] = useState('');
  const current =
    students?.length === 1
      ? students[0]
      : students?.find((student) => student.enrollmentId === allowanceFor);

  async function overrideLesson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lessonStart = field(event, 'lessonStart');
    await run(
      () =>
        ops.overrideLesson(
          field(event, 'enrollmentId'),
          new Date(lessonStart).toISOString(),
          field(event, 'reason'),
        ),
      {
        fallback: 'Could not let this lesson through.',
        done: 'The learner can join this lesson without paying first.',
      },
    );
  }

  async function overrideAllowance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = field(event, 'target');
    const enrollmentId = field(event, 'enrollmentId');
    const familyId =
      students?.find((student) => student.enrollmentId === enrollmentId)?.familyId ??
      field(event, 'familyId');
    const saved = await run(
      () =>
        ops.overrideAllowance({
          ...(target === 'family' ? { familyId } : { enrollmentId }),
          allowanceWeeks: Number(field(event, 'allowanceWeeks')),
          reason: field(event, 'reason'),
        }),
      {
        fallback: 'Could not change the allowance.',
        done: (outcome) => `Allowance set to ${weeksText(outcome.allowanceWeeks)}.`,
      },
    );
    if (saved) onSaved?.();
  }

  return (
    <>
      <ActionStatus error={error} notice={notice} />
      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Let one lesson through without payment</h3>
        <form className={adminFieldRowClass} onSubmit={(e) => void overrideLesson(e)}>
          <EnrollmentField
            id={`${fid}-overrideLesson-enrollmentId`}
            students={students}
            lookups={lookups}
          />
          <AdminField
            id={`${fid}-overrideLesson-lessonStart`}
            label="Lesson start (your time)"
            required
          >
            <Input
              id={`${fid}-overrideLesson-lessonStart`}
              type="datetime-local"
              name="lessonStart"
              required
            />
          </AdminField>
          <AdminField id={`${fid}-overrideLesson-reason`} label="Reason" required>
            <Input
              id={`${fid}-overrideLesson-reason`}
              name="reason"
              required
              minLength={3}
              maxLength={1000}
            />
          </AdminField>
          <AdminSubmitButton pending={busy} variant="outline">
            Allow this lesson
          </AdminSubmitButton>
        </form>
      </div>

      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Unpaid lesson allowance</h3>
        <p className="text-sm text-muted-foreground">
          How long a prepaid student can keep joining lessons their credit doesn’t cover.
          Choose 0 weeks to need payment before every lesson. A class’s own allowance is
          used before the family’s.
          {current
            ? ` Now ${weeksText(current.allowance.weeks)}, ${ALLOWANCE_SOURCE[current.allowance.source]}.`
            : ''}
        </p>
        <form className={adminFieldRowClass} onSubmit={(e) => void overrideAllowance(e)}>
          <AdminField id={`${fid}-overrideAllowance-target`} label="For">
            <AdminNativeSelect
              id={`${fid}-overrideAllowance-target`}
              name="target"
              value={allowanceTarget}
              onChange={(event) =>
                setAllowanceTarget(event.target.value as 'enrollment' | 'family')
              }
            >
              <option value="enrollment">
                {students ? 'This class only' : 'One classroom'}
              </option>
              <option value="family">
                {students ? 'All of the family’s classes' : 'A whole family'}
              </option>
            </AdminNativeSelect>
          </AdminField>
          {students || allowanceTarget === 'enrollment' ? (
            <EnrollmentField
              id={`${fid}-overrideAllowance-enrollmentId`}
              students={students}
              lookups={lookups}
              value={allowanceFor}
              onChange={setAllowanceFor}
            />
          ) : (
            <LookupSelect
              id={`${fid}-overrideAllowance-familyId`}
              name="familyId"
              label="Family"
              required
              options={lookupOptions.families(lookups)}
            />
          )}
          <AdminField
            id={`${fid}-overrideAllowance-allowanceWeeks`}
            label="Weeks"
            required
          >
            <AdminNativeSelect
              id={`${fid}-overrideAllowance-allowanceWeeks`}
              key={current ? `${current.enrollmentId}:${current.allowance.weeks}` : ''}
              name="allowanceWeeks"
              required
              defaultValue={current?.allowance.weeks ?? 1}
            >
              {Array.from({ length: 9 }, (_, weeks) => (
                <option key={weeks} value={weeks}>
                  {weeksText(weeks)}
                </option>
              ))}
            </AdminNativeSelect>
          </AdminField>
          <AdminField id={`${fid}-overrideAllowance-reason`} label="Reason" required>
            <Input
              id={`${fid}-overrideAllowance-reason`}
              name="reason"
              required
              minLength={3}
              maxLength={1000}
            />
          </AdminField>
          <AdminSubmitButton pending={busy} variant="outline">
            Set allowance
          </AdminSubmitButton>
        </form>
      </div>
    </>
  );
}
