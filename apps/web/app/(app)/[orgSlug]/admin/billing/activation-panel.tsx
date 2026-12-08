'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type {
  ClassroomActivationDryRunVM,
  ClassroomActivationPreviewVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Badge, Button, Input, Label } from '@iconicedu/ui-web';
import {
  ACTIVATION_ISSUE_LABELS,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import { ActionStatus, useStaffAction } from './use-staff-action';

function ActivateForm({
  classroom,
  busy,
  onActivate,
}: {
  classroom: ClassroomActivationPreviewVM;
  busy: boolean;
  onActivate: (input: Parameters<BillingOperationsApi['activateClassroom']>[1]) => void;
}) {
  const [option, setOption] = useState<TutoringPaymentOption>(
    classroom.paymentOption ?? 'lesson_credit',
  );
  const [problem, setProblem] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    const credit = value('openingCredit');
    const openingCreditMinor =
      credit && classroom.currency
        ? parseMajorToMinor(credit, classroom.currency)
        : undefined;
    if (openingCreditMinor === null) {
      setProblem('Enter the opening credit as an amount, for example 45.00.');
      return;
    }
    setProblem('');
    onActivate({
      billingFamilyId: value('billingFamilyId'),
      paymentOption: option,
      billingStartDate: value('billingStartDate') || undefined,
      payingGuardianAccountId:
        option === 'pay_after' ? value('payingGuardianAccountId') : undefined,
      termsVersion: option === 'pay_after' ? value('termsVersion') : undefined,
      openingCreditMinor: openingCreditMinor || undefined,
      openingCreditReference: value('openingCreditReference') || undefined,
      legacyCollectionClosed: data.get('legacyCollectionClosed') === 'on',
      reason: value('reason'),
    });
  }

  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
      <Label className="grid gap-2">
        Billing family
        <select
          name="billingFamilyId"
          required
          className="h-9 rounded-md border bg-background px-2"
          defaultValue={
            classroom.billingFamilyIds.length === 1 ? classroom.billingFamilyIds[0] : ''
          }
        >
          <option value="" disabled>
            Choose the paying family
          </option>
          {classroom.billingFamilyIds.map((familyId) => (
            <option key={familyId} value={familyId}>
              {familyId}
            </option>
          ))}
        </select>
      </Label>
      <Label className="grid gap-2">
        Payment option
        <select
          className="h-9 rounded-md border bg-background px-2"
          value={option}
          onChange={(event) => setOption(event.target.value as TutoringPaymentOption)}
        >
          <option value="lesson_credit">Lesson credit (pay before)</option>
          <option value="pay_after">Pay after lessons</option>
        </select>
      </Label>
      <Label className="grid gap-2">
        Billing starts
        <Input
          type="date"
          name="billingStartDate"
          defaultValue={classroom.proposedBillingStartDate ?? ''}
        />
      </Label>
      {option === 'pay_after' && (
        <>
          <Label className="grid gap-2">
            Paying guardian account ID
            <Input name="payingGuardianAccountId" required />
          </Label>
          <Label className="grid gap-2">
            Accepted terms version
            <Input name="termsVersion" required maxLength={64} />
          </Label>
        </>
      )}
      <Label className="grid gap-2">
        Unused legacy credit ({classroom.currency ?? 'currency'})
        <Input name="openingCredit" inputMode="decimal" placeholder="0.00" />
      </Label>
      <Label className="grid gap-2">
        Legacy reference
        <Input name="openingCreditReference" maxLength={200} />
      </Label>
      <Label className="grid gap-2 sm:col-span-2">
        Reason
        <Input name="reason" required minLength={3} maxLength={1000} />
      </Label>
      <Label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" name="legacyCollectionClosed" required />
        The legacy payment link and balance are closed, so the family is not charged
        twice.
      </Label>
      {problem && (
        <p role="alert" className="text-sm text-destructive sm:col-span-2">
          {problem}
        </p>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy}>
          Start monthly billing
        </Button>
      </div>
    </form>
  );
}

/** TASK-041: move existing classrooms onto monthly billing, with a dry run first. */
export function ActivationPanel({ ops }: { ops: BillingOperationsApi }) {
  const [dryRun, setDryRun] = useState<ClassroomActivationDryRunVM>();
  const [activating, setActivating] = useState<string>();
  const { busy, error, notice, run } = useStaffAction();

  const load = useCallback(async () => {
    const result = await run(() => ops.activationDryRun(), {
      fallback: 'Could not load classrooms awaiting activation.',
      keepMessages: true,
    });
    if (result) setDryRun(result);
  }, [ops, run]);

  useEffect(() => {
    void load();
  }, [load]);

  async function activate(
    learningSpaceId: string,
    input: Parameters<BillingOperationsApi['activateClassroom']>[1],
  ) {
    const result = await run(() => ops.activateClassroom(learningSpaceId, input), {
      fallback: 'Could not start monthly billing for this classroom.',
      done: (outcome) => `Monthly billing starts ${outcome.billingStartDate}.`,
    });
    if (result) {
      setActivating(undefined);
      await load();
    }
  }

  return (
    <section aria-labelledby="activation-heading" className="space-y-4">
      <h2 id="activation-heading" className="text-lg font-semibold">
        Classroom activation
      </h2>
      {dryRun && (
        <p className="text-sm text-muted-foreground">
          {dryRun.summary.ready} of {dryRun.summary.classrooms} classrooms are ready.{' '}
          {dryRun.manualChecks.join(' ')}
          {dryRun.truncated && ' Only the first classrooms are shown.'}
        </p>
      )}
      <ActionStatus error={error} notice={notice} />
      {dryRun && dryRun.classrooms.length === 0 && (
        <p>Every classroom is already on monthly billing.</p>
      )}
      <ul className="space-y-3">
        {dryRun?.classrooms.map((classroom) => (
          <li key={classroom.learningSpaceId} className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{classroom.title}</span>
              {classroom.lessonPrice && classroom.currency && (
                <span className="text-sm">
                  {formatMinor(
                    classroom.lessonPrice.familyPriceMinor,
                    classroom.currency,
                  )}{' '}
                  a lesson · tutor{' '}
                  {formatMinor(classroom.lessonPrice.tutorPayMinor, classroom.currency)}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {classroom.issues.map((issue) => (
                <Badge key={issue} variant="secondary">
                  {ACTIVATION_ISSUE_LABELS[issue]}
                </Badge>
              ))}
              {classroom.ready && <Badge>Ready</Badge>}
            </div>
            {activating === classroom.learningSpaceId ? (
              <ActivateForm
                classroom={classroom}
                busy={busy}
                onActivate={(input) => void activate(classroom.learningSpaceId, input)}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!classroom.billingFamilyIds.length}
                onClick={() => setActivating(classroom.learningSpaceId)}
              >
                Activate…
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
