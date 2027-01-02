'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type {
  ClassroomBillingEnrollmentVM,
  PaymentOptionSwitchPreviewVM,
  SwitchPaymentOptionPayload,
  TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  AdminField,
  AdminFormStatus,
  AdminSubmitButton,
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
import { actionError } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/use-staff-action';

export const PAYMENT_OPTION_LABEL: Record<TutoringPaymentOption, string> = {
  lesson_credit: 'Prepaid credit',
  pay_after: 'Postpaid monthly',
};

const OPTION_DETAIL: Record<TutoringPaymentOption, string> = {
  lesson_credit: 'The family pays before lessons, from their credit.',
  pay_after: 'Lessons go on a monthly bill after they happen.',
};

export type PaymentOptionOps = Pick<
  BillingOperationsApi,
  'previewSwitch' | 'switchOption' | 'lookups'
>;

const other = (option: TutoringPaymentOption): TutoringPaymentOption =>
  option === 'pay_after' ? 'lesson_credit' : 'pay_after';

function refusalText(preview: PaymentOptionSwitchPreviewVM) {
  switch (preview.refusal) {
    case 'effective_date_past':
      return 'The date has passed. Choose today or later.';
    case 'no_change':
      return `This class is already ${PAYMENT_OPTION_LABEL[preview.toOption].toLowerCase()} on that date.`;
    case 'later_switch_exists':
      return 'A change is already set for that date or later. Choose a date after it.';
    case 'classroom_not_active':
      return 'Only an active class can change how it is paid.';
    default:
      return '';
  }
}

/** Postpaid needs the guardian who pays and the terms they agreed to. */
function ConsentFields({
  id,
  familyId,
  ops,
}: {
  id: string;
  familyId: string;
  ops: PaymentOptionOps;
}) {
  const lookups = useBillingLookups(ops);
  return (
    <>
      <LookupSelect
        id={`${id}-guardian`}
        name="payingGuardianAccountId"
        label="Paying guardian"
        required
        options={lookupOptions.guardians(lookups, familyId)}
      />
      <AdminField id={`${id}-terms`} label="Accepted terms version" required>
        <Input id={`${id}-terms`} name="acceptedTermsVersion" required maxLength={100} />
      </AdminField>
    </>
  );
}

function SwitchForm({
  id,
  title,
  enrollment,
  toOption,
  ops,
  busy,
  onSubmit,
}: {
  id: string;
  title: string;
  enrollment: ClassroomBillingEnrollmentVM;
  toOption: TutoringPaymentOption;
  ops: PaymentOptionOps;
  busy: boolean;
  onSubmit: (input: SwitchPaymentOptionPayload) => void;
}) {
  // Empty until the API suggests a date: the next 1st, so a month is billed one way.
  const [date, setDate] = useState('');
  const [preview, setPreview] = useState<PaymentOptionSwitchPreviewVM>();
  const [error, setError] = useState('');
  // One key per open form, so sending it again never switches twice.
  const [key] = useState(() => operationKey('switch'));

  useEffect(() => {
    // The suggested date's own preview is already on screen.
    if (date && preview?.effectiveFrom === date) return;
    let stale = false;
    ops.previewSwitch(enrollment.id, toOption, date || undefined).then(
      (result) => {
        if (stale) return;
        setError('');
        setPreview(result);
        setDate(result.effectiveFrom);
      },
      (caught) => {
        if (stale) return;
        setPreview(undefined);
        setError(actionError(caught, 'Could not check this change. Try another date.'));
      },
    );
    return () => {
      stale = true;
    };
    // Only a new date needs checking again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, enrollment.id, ops, toOption]);

  const checked = preview?.effectiveFrom === date ? preview : undefined;
  const label = PAYMENT_OPTION_LABEL[toOption];

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!checked || checked.refusal) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    onSubmit({
      toOption,
      effectiveFrom: checked.effectiveFrom,
      reason: text('reason'),
      operationKey: key,
      ...(checked.needsPayAfterConsent
        ? {
            payingGuardianAccountId: text('payingGuardianAccountId'),
            acceptedTermsVersion: text('acceptedTermsVersion'),
          }
        : {}),
    });
  };

  return (
    <form
      id={id}
      aria-label={`Change how ${title} is paid`}
      className="mt-4 space-y-4 rounded-lg border border-border/60 bg-background p-4"
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <AdminField id={`${id}-from`} label={`${label} from`} required>
          <Input
            id={`${id}-from`}
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </AdminField>
        <AdminField id={`${id}-reason`} label="Reason" required>
          <Input
            id={`${id}-reason`}
            name="reason"
            required
            minLength={3}
            maxLength={1000}
            placeholder="Agreed with the family"
          />
        </AdminField>
        {toOption === 'pay_after' ? (
          <ConsentFields id={id} familyId={enrollment.familyId} ops={ops} />
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {OPTION_DETAIL[toOption]} Lessons before this date stay{' '}
        {PAYMENT_OPTION_LABEL[other(toOption)].toLowerCase()}. The family is told.
        {checked && !checked.refusal && checked.releasedLessonCount > 0
          ? ` ${formatMinor(checked.releasedCreditMinor, checked.currency)} set aside for ${
              checked.releasedLessonCount === 1
                ? '1 lesson'
                : `${checked.releasedLessonCount} lessons`
            } goes back to the family’s credit.`
          : ''}
      </p>
      <AdminFormStatus error={error || (checked ? refusalText(checked) : '')} />
      <AdminSubmitButton pending={busy} disabled={!checked || Boolean(checked.refusal)}>
        {`Change to ${label.toLowerCase()}`}
      </AdminSubmitButton>
    </form>
  );
}

/** How one student's family pays for this class, and a form to change it from a date. */
export function PaymentOptionRow({
  title,
  enrollment,
  ops,
  canSwitch,
  busy,
  editing,
  onToggle,
  onSubmit,
}: {
  title: string;
  enrollment: ClassroomBillingEnrollmentVM;
  ops: PaymentOptionOps;
  canSwitch: boolean;
  busy: boolean;
  editing: boolean;
  onToggle: () => void;
  onSubmit: (input: SwitchPaymentOptionPayload) => void;
}) {
  const formId = `payment-option-${enrollment.id}`;
  const { paymentOption, upcomingPaymentOption: upcoming } = enrollment;
  // After a change already set, the next one goes back the other way.
  const toOption = other(upcoming?.option ?? paymentOption);
  return (
    <li className={cn('px-4 py-4 transition-colors sm:px-5', editing && 'bg-muted/30')}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium">{title}</p>
            <Badge variant="secondary" className="font-normal">
              {PAYMENT_OPTION_LABEL[paymentOption]}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">{OPTION_DETAIL[paymentOption]}</p>
          {upcoming ? (
            <p className="text-sm">
              {`${PAYMENT_OPTION_LABEL[upcoming.option]} from ${upcoming.effectiveFrom}`}
            </p>
          ) : null}
        </div>
        {canSwitch && enrollment.status === 'active' ? (
          <Button
            size="sm"
            variant={editing ? 'secondary' : 'outline'}
            aria-expanded={editing}
            aria-controls={formId}
            aria-label={`Change how ${title} is paid`}
            onClick={onToggle}
          >
            <ArrowLeftRight aria-hidden />
            {editing ? 'Cancel' : 'Change'}
          </Button>
        ) : null}
      </div>
      {editing ? (
        <SwitchForm
          id={formId}
          title={title}
          enrollment={enrollment}
          toOption={toOption}
          ops={ops}
          busy={busy}
          onSubmit={onSubmit}
        />
      ) : null}
    </li>
  );
}
