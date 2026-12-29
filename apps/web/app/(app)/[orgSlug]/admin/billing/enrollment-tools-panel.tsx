'use client';

import { cn } from '@iconicedu/ui-web/lib/utils';

import { ADMIN_SURFACE_CLASS } from '@iconicedu/web/components/admin/admin-table';

import { useState, useId, type FormEvent } from 'react';
import type {
  PaymentOptionSwitchPreviewVM,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormStatus,
  AdminNativeSelect,
  AdminSubmitButton,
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
import { JoinPaymentForms } from './join-payment-forms';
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
 * Per-classroom billing tools for any enrollment: switch the payment option
 * (TASK-010), pay before join (TASK-032) and lesson changes. A classroom's own page
 * offers the same forms for its students.
 */
export function EnrollmentToolsPanel({ ops }: { ops: BillingOperationsApi }) {
  const fid = useId();
  const [preview, setPreview] = useState<PaymentOptionSwitchPreviewVM>();
  const [switchInput, setSwitchInput] = useState<{
    enrollmentId: string;
    toOption: TutoringPaymentOption;
  }>();
  const { busy, error, notice, run } = useStaffAction();
  const lookups = useBillingLookups(ops);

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

  return (
    <section aria-labelledby="enrollment-tools-heading" className="space-y-6">
      <h2 id="enrollment-tools-heading" className="sr-only">
        Classroom billing tools
      </h2>
      <ActionStatus error={error} notice={notice} />

      <div className={cn(ADMIN_SURFACE_CLASS, 'space-y-3')}>
        <h3 className="text-sm font-semibold">Switch payment option</h3>
        <form className={adminFieldRowClass} onSubmit={(e) => void previewSwitch(e)}>
          <LookupSelect
            id={`${fid}-previewSwitch-enrollmentId`}
            name="enrollmentId"
            label="Enrollment"
            required
            options={lookupOptions.enrollments(lookups)}
          />
          <AdminField id={`${fid}-previewSwitch-toOption`} label="Switch to">
            <AdminNativeSelect id={`${fid}-previewSwitch-toOption`} name="toOption">
              <option value="pay_after">Pay after lessons</option>
              <option value="lesson_credit">Lesson credit</option>
            </AdminNativeSelect>
          </AdminField>
          <AdminField id={`${fid}-previewSwitch-effectiveFrom`} label="From">
            <Input
              id={`${fid}-previewSwitch-effectiveFrom`}
              type="date"
              name="effectiveFrom"
            />
          </AdminField>
          <AdminSubmitButton pending={busy} variant="outline">
            Preview switch
          </AdminSubmitButton>
        </form>
        {preview && (
          <div className="space-y-2 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5">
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
              <AdminFormStatus error={REFUSALS[preview.refusal]} />
            ) : (
              <form
                className={adminFieldRowClass}
                onSubmit={(e) => void confirmSwitch(e)}
              >
                {preview.needsPayAfterConsent && (
                  <>
                    <LookupSelect
                      id={`${fid}-confirmSwitch-payingGuardianAccountId`}
                      name="payingGuardianAccountId"
                      label="Paying guardian"
                      required
                      options={lookupOptions.guardians(
                        lookups,
                        lookupOptions.enrollmentFamily(
                          lookups,
                          switchInput?.enrollmentId,
                        ),
                      )}
                    />
                    <AdminField
                      id={`${fid}-confirmSwitch-acceptedTermsVersion`}
                      label="Accepted terms version"
                      required
                    >
                      <Input
                        id={`${fid}-confirmSwitch-acceptedTermsVersion`}
                        name="acceptedTermsVersion"
                        required
                        maxLength={100}
                      />
                    </AdminField>
                  </>
                )}
                <AdminField id={`${fid}-confirmSwitch-reason`} label="Reason" required>
                  <Input
                    id={`${fid}-confirmSwitch-reason`}
                    name="reason"
                    required
                    minLength={3}
                    maxLength={1000}
                  />
                </AdminField>
                <AdminSubmitButton pending={busy}>Confirm switch</AdminSubmitButton>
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

      <JoinPaymentForms ops={ops} />

      <LessonChangesPanel ops={ops} />
    </section>
  );
}
