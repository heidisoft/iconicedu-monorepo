'use client';

import { ADMIN_LIST_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type {
  ClassroomActivationDryRunVM,
  ClassroomActivationPreviewVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import {
  ACTIVATION_ISSUE_LABELS,
  type BillingOperationsApi,
} from '@iconicedu/web/lib/billing/billing-operations.api';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';
import {
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
} from '@iconicedu/web/components/admin/lookup-select';
import type { BillingLookupsVM } from '@iconicedu/shared-types';
import { ActionStatus, useStaffAction } from './use-staff-action';

function ActivateForm({
  classroom,
  lookups,
  busy,
  onActivate,
  onCancel,
}: {
  classroom: ClassroomActivationPreviewVM;
  lookups: BillingLookupsVM | null;
  busy: boolean;
  onActivate: (input: Parameters<BillingOperationsApi['activateClassroom']>[1]) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [option, setOption] = useState<TutoringPaymentOption>(
    classroom.paymentOption ?? 'lesson_credit',
  );
  const [problem, setProblem] = useState('');
  const [familyId, setFamilyId] = useState(
    classroom.billingFamilyIds.length === 1 ? classroom.billingFamilyIds[0]! : '',
  );
  const familyNames = lookupOptions.families(lookups);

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
    <form className="space-y-4" onSubmit={submit}>
      <AdminFieldGroup columns={2}>
        <AdminField id={`${id}-family`} label="Billing family" required>
          <AdminNativeSelect
            id={`${id}-family`}
            name="billingFamilyId"
            required
            value={familyId}
            onChange={(event) => setFamilyId(event.target.value)}
          >
            <option value="" disabled>
              Choose the paying family
            </option>
            {classroom.billingFamilyIds.map((optionId) => (
              <option key={optionId} value={optionId}>
                {lookupName(familyNames, optionId)}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
        <AdminField id={`${id}-option`} label="Payment option">
          <AdminNativeSelect
            id={`${id}-option`}
            value={option}
            onChange={(event) => setOption(event.target.value as TutoringPaymentOption)}
          >
            <option value="lesson_credit">Lesson credit (pay before)</option>
            <option value="pay_after">Pay after lessons</option>
          </AdminNativeSelect>
        </AdminField>
        <AdminField id={`${id}-start`} label="Billing starts">
          <Input
            id={`${id}-start`}
            type="date"
            name="billingStartDate"
            defaultValue={classroom.proposedBillingStartDate ?? ''}
          />
        </AdminField>
        {option === 'pay_after' && (
          <>
            <LookupSelect
              key={familyId}
              id={`${id}-guardian`}
              name="payingGuardianAccountId"
              label="Paying guardian"
              required
              options={lookupOptions.guardians(lookups, familyId || null)}
            />
            <AdminField id={`${id}-terms`} label="Accepted terms version" required>
              <Input id={`${id}-terms`} name="termsVersion" required maxLength={64} />
            </AdminField>
          </>
        )}
        <AdminField
          id={`${id}-credit`}
          label={`Unused legacy credit (${classroom.currency ?? 'currency'})`}
          error={problem}
        >
          <Input
            id={`${id}-credit`}
            name="openingCredit"
            inputMode="decimal"
            placeholder="0.00"
            aria-invalid={problem ? true : undefined}
          />
        </AdminField>
        <AdminField id={`${id}-reference`} label="Legacy reference">
          <Input id={`${id}-reference`} name="openingCreditReference" maxLength={200} />
        </AdminField>
        <AdminField id={`${id}-reason`} label="Reason" required className="sm:col-span-2">
          <Input
            id={`${id}-reason`}
            name="reason"
            required
            minLength={3}
            maxLength={1000}
          />
        </AdminField>
        <AdminToggleField
          id={`${id}-closed`}
          label="The legacy payment link and balance are closed, so the family is not charged twice."
          className="sm:col-span-2"
        >
          <AdminNativeCheckbox
            id={`${id}-closed`}
            name="legacyCollectionClosed"
            required
          />
        </AdminToggleField>
      </AdminFieldGroup>
      <AdminFormActions>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <AdminSubmitButton pending={busy}>Start monthly billing</AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}

/** TASK-041: move existing classrooms onto monthly billing, with a dry run first. */
export function ActivationPanel({ ops }: { ops: BillingOperationsApi }) {
  const [dryRun, setDryRun] = useState<ClassroomActivationDryRunVM>();
  const [activating, setActivating] = useState<string>();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(ops);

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
      <h2 id="activation-heading" className="text-base font-semibold tracking-tight">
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
      <ul className={ADMIN_LIST_CLASS}>
        {dryRun?.classrooms.map((classroom) => (
          <li key={classroom.learningSpaceId} className="space-y-2 px-5 py-4">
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
                lookups={lookups}
                busy={busy}
                onActivate={(input) => void activate(classroom.learningSpaceId, input)}
                onCancel={() => setActivating(undefined)}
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
