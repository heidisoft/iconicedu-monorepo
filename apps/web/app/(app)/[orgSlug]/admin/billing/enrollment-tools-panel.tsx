'use client';

import { useState, type FormEvent } from 'react';
import type {
  PaymentOptionSwitchPreviewVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Button, Input, Label } from '@iconicedu/ui-web';
import {
  operationKey,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { LessonChangesPanel } from './lesson-changes-panel';
import { ActionStatus, useStaffAction } from './use-staff-action';

const REFUSALS = {
  effective_date_past: 'The date has passed. Choose today or later.',
  no_change: 'The classroom already uses this option on that date.',
  later_switch_exists: 'A later switch is already recorded.',
  classroom_not_active: 'The classroom is not active.',
} as const;

const OPTION_LABELS = {
  lesson_credit: 'Lesson credit',
  pay_after: 'Pay after lessons',
} as const;

function field(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? '').trim();
}

/**
 * Per-classroom billing tools: switch the payment option (TASK-010), let one
 * lesson through the pay-before-join check, and change the unpaid allowance
 * for a classroom or family (TASK-032). Enrollment and family IDs come from
 * the classroom's billing details.
 */
export function EnrollmentToolsPanel({ ops }: { ops: BillingOperationsApi }) {
  const [preview, setPreview] = useState<PaymentOptionSwitchPreviewVM>();
  const [switchInput, setSwitchInput] = useState<{
    enrollmentId: string;
    toOption: TutoringPaymentOption;
  }>();
  const { busy, error, notice, run } = useStaffAction();

  async function previewSwitch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const enrollmentId = field(event, 'enrollmentId');
    const toOption = field(event, 'toOption') as TutoringPaymentOption;
    const effectiveFrom = field(event, 'effectiveFrom') || undefined;
    const result = await run(
      () => ops.previewSwitch(enrollmentId, toOption, effectiveFrom),
      {
        fallback: 'Could not preview the switch.',
      },
    );
    setPreview(result);
    setSwitchInput(result ? { enrollmentId, toOption } : undefined);
  }

  async function confirmSwitch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !switchInput) return;
    const result = await run(
      () =>
        ops.switchOption(switchInput.enrollmentId, {
          toOption: switchInput.toOption,
          effectiveFrom: preview.effectiveFrom,
          reason: field(event, 'reason'),
          operationKey: operationKey('switch'),
          payingGuardianAccountId: preview.needsPayAfterConsent
            ? field(event, 'payingGuardianAccountId')
            : undefined,
          acceptedTermsVersion: preview.needsPayAfterConsent
            ? field(event, 'acceptedTermsVersion')
            : undefined,
        }),
      {
        fallback: 'Could not switch the payment option.',
        done: `Switched to ${OPTION_LABELS[switchInput.toOption]} from ${preview.effectiveFrom}. The family has been told.`,
      },
    );
    if (result) setPreview(result);
  }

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
    const targetId = field(event, 'targetId');
    await run(
      () =>
        ops.overrideAllowance({
          ...(target === 'family' ? { familyId: targetId } : { enrollmentId: targetId }),
          allowanceWeeks: Number(field(event, 'allowanceWeeks')),
          reason: field(event, 'reason'),
        }),
      {
        fallback: 'Could not change the allowance.',
        done: (outcome) => `Allowance set to ${outcome.allowanceWeeks} week(s).`,
      },
    );
  }

  return (
    <section aria-labelledby="enrollment-tools-heading" className="space-y-6">
      <h2 id="enrollment-tools-heading" className="text-lg font-semibold">
        Classroom billing tools
      </h2>
      <ActionStatus error={error} notice={notice} />

      <div className="space-y-3">
        <h3 className="font-medium">Switch payment option</h3>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => void previewSwitch(e)}
        >
          <Label className="grid gap-2">
            Enrollment ID
            <Input name="enrollmentId" required />
          </Label>
          <Label className="grid gap-2">
            Switch to
            <select name="toOption" className="h-9 rounded-md border bg-background px-2">
              <option value="pay_after">Pay after lessons</option>
              <option value="lesson_credit">Lesson credit</option>
            </select>
          </Label>
          <Label className="grid gap-2">
            From (optional)
            <Input type="date" name="effectiveFrom" />
          </Label>
          <Button type="submit" variant="outline" disabled={busy}>
            Preview switch
          </Button>
        </form>
        {preview && (
          <div className="space-y-2 rounded-md border p-3">
            <p>
              {preview.classroomTitle ?? 'Classroom'}: {OPTION_LABELS[preview.fromOption]}{' '}
              → {OPTION_LABELS[preview.toOption]} from {preview.effectiveFrom}.
            </p>
            {preview.releasedLessonCount > 0 && (
              <p className="text-sm">
                {formatMinor(preview.releasedCreditMinor, preview.currency)} reserved for{' '}
                {preview.releasedLessonCount} lesson(s) goes back to the family&apos;s
                credit.
              </p>
            )}
            {preview.refusal ? (
              <p role="alert" className="text-sm text-destructive">
                {REFUSALS[preview.refusal]}
              </p>
            ) : (
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => void confirmSwitch(e)}
              >
                {preview.needsPayAfterConsent && (
                  <>
                    <Label className="grid gap-2">
                      Paying guardian account ID
                      <Input name="payingGuardianAccountId" required />
                    </Label>
                    <Label className="grid gap-2">
                      Accepted terms version
                      <Input name="acceptedTermsVersion" required maxLength={100} />
                    </Label>
                  </>
                )}
                <Label className="grid gap-2">
                  Reason
                  <Input name="reason" required minLength={3} maxLength={1000} />
                </Label>
                <Button type="submit" disabled={busy}>
                  Confirm switch
                </Button>
              </form>
            )}
            {preview.history.length > 0 && (
              <ul className="text-sm text-muted-foreground">
                {preview.history.map((change) => (
                  <li key={change.changeId}>
                    {change.effectiveFrom}: {OPTION_LABELS[change.fromOption]} →{' '}
                    {OPTION_LABELS[change.toOption]} ({change.reason})
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Let one lesson through without payment</h3>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => void overrideLesson(e)}
        >
          <Label className="grid gap-2">
            Enrollment ID
            <Input name="enrollmentId" required />
          </Label>
          <Label className="grid gap-2">
            Lesson start (your time)
            <Input type="datetime-local" name="lessonStart" required />
          </Label>
          <Label className="grid gap-2">
            Reason
            <Input name="reason" required minLength={3} maxLength={1000} />
          </Label>
          <Button type="submit" variant="outline" disabled={busy}>
            Allow this lesson
          </Button>
        </form>
      </div>

      <div className="space-y-3">
        <h3 className="font-medium">Unpaid lesson allowance</h3>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => void overrideAllowance(e)}
        >
          <Label className="grid gap-2">
            For
            <select name="target" className="h-9 rounded-md border bg-background px-2">
              <option value="enrollment">One classroom (enrollment ID)</option>
              <option value="family">A whole family (family ID)</option>
            </select>
          </Label>
          <Label className="grid gap-2">
            ID
            <Input name="targetId" required />
          </Label>
          <Label className="grid gap-2">
            Weeks (0–8)
            <Input
              type="number"
              name="allowanceWeeks"
              min={0}
              max={8}
              required
              defaultValue={1}
            />
          </Label>
          <Label className="grid gap-2">
            Reason
            <Input name="reason" required minLength={3} maxLength={1000} />
          </Label>
          <Button type="submit" variant="outline" disabled={busy}>
            Set allowance
          </Button>
        </form>
      </div>

      <LessonChangesPanel ops={ops} />
    </section>
  );
}
