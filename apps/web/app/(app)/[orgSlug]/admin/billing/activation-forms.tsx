'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  earliestBillingStart,
  type ActivateClassroomPayload,
  type ActivatedClassroomVM,
  type AddEarlierLessonsPayload,
  type BillingLookupsVM,
  type ClassroomActivationPreviewVM,
  type PastLessonsPayment,
  type PastLessonsPreviewVM,
  type PreviewPastLessonsPayload,
  type TutoringPaymentOption,
} from '@iconicedu/shared-types';
import { Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormActions,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import {
  LookupSelect,
  lookupName,
  lookupOptions,
} from '@iconicedu/web/components/admin/lookup-select';
import { parseMajorToMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import { PastLessonsPreview } from './past-lessons-preview';

type Preview = (
  input: PreviewPastLessonsPayload,
) => Promise<PastLessonsPreviewVM | undefined>;

/** The dates staff chose, offered again for the next classroom. */
export interface ActivationDates {
  billingStartDate: string;
  regularBillingFrom: string;
}

/** A field of one student, so a group class can ask for each in one form. */
const field = (learnerId: string | null, name: string) => `${learnerId ?? ''}:${name}`;

function reader(form: HTMLFormElement) {
  const data = new FormData(form);
  return (name: string) => String(data.get(name) ?? '').trim();
}

/** Credit typed as an amount; null when it isn't one. */
function creditFields(
  value: (name: string) => string,
  learnerId: string | null,
  currency: string | null,
) {
  const typed = value(field(learnerId, 'openingCredit'));
  const minor = typed && currency ? parseMajorToMinor(typed, currency) : undefined;
  if (minor === null) return null;
  return {
    openingCreditMinor: minor || undefined,
    openingCreditReference:
      value(field(learnerId, 'openingCreditReference')) || undefined,
  };
}

const CREDIT_PROBLEM = 'Enter the credit as an amount, for example 45.00.';

/** How one student's past lessons are paid, and the credit that covers them. */
function PastPaymentFields({
  id,
  learnerId,
  currency,
  past,
  defaultPayment = 'bill',
}: {
  id: string;
  learnerId: string | null;
  currency: string | null;
  past: boolean;
  defaultPayment?: PastLessonsPayment;
}) {
  return (
    <>
      {past && (
        <AdminField
          id={`${id}-past`}
          label="Lessons before regular billing"
          description="Already paid uses the credit below. What is left stays as credit."
          className="sm:col-span-2"
        >
          <AdminNativeSelect
            id={`${id}-past`}
            name={field(learnerId, 'pastLessonsPayment')}
            defaultValue={defaultPayment}
          >
            <option value="bill">Bill them after the month</option>
            <option value="credit">Already paid: use the family’s credit</option>
          </AdminNativeSelect>
        </AdminField>
      )}
      <AdminField
        id={`${id}-credit`}
        label={`Unused legacy credit (${currency ?? 'currency'})`}
      >
        <Input
          id={`${id}-credit`}
          name={field(learnerId, 'openingCredit')}
          inputMode="decimal"
          placeholder="0.00"
        />
      </AdminField>
      <AdminField id={`${id}-reference`} label="Legacy reference">
        <Input
          id={`${id}-reference`}
          name={field(learnerId, 'openingCreditReference')}
          maxLength={200}
        />
      </AdminField>
    </>
  );
}

/** Reason, the closed-link confirmation and, when it matters, recorded link payments. */
function ConfirmFields({
  id,
  past,
  start,
  linkPayment,
}: {
  id: string;
  past: boolean;
  start: string;
  linkPayment: boolean;
}) {
  return (
    <AdminFieldGroup columns={1}>
      <AdminField id={`${id}-reason`} label="Reason" required>
        <Input
          id={`${id}-reason`}
          name="reason"
          required
          minLength={3}
          maxLength={1000}
        />
      </AdminField>
      {past && linkPayment && (
        <AdminToggleField
          id={`${id}-reviewed`}
          label="The recorded payment link payments were for something else, not these lessons."
        >
          <AdminNativeCheckbox id={`${id}-reviewed`} name="pastPaymentsReviewed" />
        </AdminToggleField>
      )}
      <AdminToggleField
        id={`${id}-closed`}
        label="The legacy payment link and balance are closed, so the family is not charged twice."
        description={
          past
            ? `Nothing for lessons from ${start} has been collected outside the app, except the credit entered here.`
            : undefined
        }
      >
        <AdminNativeCheckbox id={`${id}-closed`} name="legacyCollectionClosed" required />
      </AdminToggleField>
    </AdminFieldGroup>
  );
}

/**
 * The check staff must run before billing past lessons. Changing a date, a payer or the
 * credit drops it, so what they approve is what was checked.
 */
function usePastCheck(onPreview: Preview) {
  const form = useRef<HTMLFormElement>(null);
  const [preview, setPreview] = useState<PastLessonsPreviewVM>();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState('');
  const [linkPayment, setLinkPayment] = useState(false);
  const changes = useRef(0);

  async function check(build: () => PreviewPastLessonsPayload | null) {
    const input = build();
    if (!input) return;
    const at = changes.current;
    setChecking(true);
    const result = await onPreview(input);
    setChecking(false);
    if (!result || at !== changes.current) return;
    if (result.blockers.some((blocker) => blocker.code === 'payment_link'))
      setLinkPayment(true);
    setPreview(result);
  }

  return {
    form,
    preview,
    checking,
    problem,
    setProblem,
    linkPayment,
    check,
    cleared: Boolean(preview && preview.blockers.length === 0),
    reset: (event: FormEvent<HTMLFormElement>) => {
      const { name } = event.target as HTMLInputElement;
      // These don't change what the lessons cost.
      if (name === 'reason' || name === 'legacyCollectionClosed') return;
      changes.current += 1;
      setPreview(undefined);
    },
  };
}

function CheckAndSubmit({
  past,
  check,
  onCheck,
  busy,
  submitLabel,
  onCancel,
}: {
  past: boolean;
  check: ReturnType<typeof usePastCheck>;
  onCheck: () => void;
  busy: boolean;
  submitLabel: string;
  onCancel: () => void;
}) {
  return (
    <>
      <AdminFormStatus error={check.problem} />
      {past && check.preview && <PastLessonsPreview preview={check.preview} />}
      <AdminFormActions>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        {past && !check.cleared ? (
          <Button type="button" onClick={onCheck} disabled={busy || check.checking}>
            {check.checking ? 'Checking lessons…' : 'Check past lessons'}
          </Button>
        ) : (
          <AdminSubmitButton pending={busy}>{submitLabel}</AdminSubmitButton>
        )}
      </AdminFormActions>
    </>
  );
}

/** One student's section; a one-to-one class shows its fields without a heading. */
function StudentSection({
  name,
  grouped,
  children,
}: {
  name: string | null;
  grouped: boolean;
  children: ReactNode;
}) {
  if (!grouped) return <AdminFieldGroup columns={2}>{children}</AdminFieldGroup>;
  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">{name ?? 'Student'}</legend>
      <AdminFieldGroup columns={2}>{children}</AdminFieldGroup>
    </fieldset>
  );
}

function StudentFields({
  classroom,
  lookups,
  past,
}: {
  classroom: ClassroomActivationPreviewVM;
  lookups: BillingLookupsVM | null;
  past: boolean;
}) {
  const id = useId();
  const learnerId = classroom.learnerProfileId;
  const [option, setOption] = useState<TutoringPaymentOption>(
    classroom.paymentOption ?? 'lesson_credit',
  );
  const [familyId, setFamilyId] = useState(
    classroom.billingFamilyIds.length === 1 ? classroom.billingFamilyIds[0]! : '',
  );
  const familyNames = lookupOptions.families(lookups);
  return (
    <>
      <AdminField id={`${id}-family`} label="Billing family" required>
        <AdminNativeSelect
          id={`${id}-family`}
          name={field(learnerId, 'billingFamilyId')}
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
          name={field(learnerId, 'paymentOption')}
          value={option}
          onChange={(event) => setOption(event.target.value as TutoringPaymentOption)}
        >
          <option value="lesson_credit">Lesson credit (pay before)</option>
          <option value="pay_after">Pay after lessons</option>
        </AdminNativeSelect>
      </AdminField>
      {option === 'pay_after' && (
        <>
          <LookupSelect
            key={familyId}
            id={`${id}-guardian`}
            name={field(learnerId, 'payingGuardianAccountId')}
            label="Paying guardian"
            required
            options={lookupOptions.guardians(lookups, familyId || null)}
          />
          <AdminField id={`${id}-terms`} label="Accepted terms version" required>
            <Input
              id={`${id}-terms`}
              name={field(learnerId, 'termsVersion')}
              required
              maxLength={64}
            />
          </AdminField>
        </>
      )}
      <PastPaymentFields
        id={id}
        learnerId={learnerId}
        currency={classroom.currency}
        past={past}
      />
    </>
  );
}

/** Starts monthly billing for a student, or for a whole class from a past date (ADR-045). */
export function ActivateForm({
  classroom,
  classmates,
  today,
  lastDates,
  lookups,
  busy,
  onPreview,
  onActivate,
  onCancel,
}: {
  classroom: ClassroomActivationPreviewVM;
  /** Students of the same class not started yet; a past date starts them too. */
  classmates: ClassroomActivationPreviewVM[];
  today: string | null;
  lastDates?: ActivationDates;
  lookups: BillingLookupsVM | null;
  busy: boolean;
  onPreview: Preview;
  onActivate: (input: ActivateClassroomPayload) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const proposed = classroom.proposedBillingStartDate ?? '';
  const [start, setStart] = useState(lastDates?.billingStartDate ?? proposed);
  const [regular, setRegular] = useState(lastDates?.regularBillingFrom || proposed);
  const past = Boolean(today && start && start < today);
  const students = past ? [classroom, ...classmates] : [classroom];
  const check = usePastCheck(onPreview);

  function answers() {
    const value = reader(check.form.current!);
    const list = [];
    for (const student of students) {
      const learnerId = student.learnerProfileId;
      const credit = creditFields(value, learnerId, student.currency);
      if (!credit) {
        check.setProblem(CREDIT_PROBLEM);
        return null;
      }
      const option = value(field(learnerId, 'paymentOption')) as TutoringPaymentOption;
      const payAfter = option === 'pay_after';
      list.push({
        ...credit,
        learnerProfileId: learnerId ?? undefined,
        billingFamilyId: value(field(learnerId, 'billingFamilyId')),
        paymentOption: option,
        payingGuardianAccountId: payAfter
          ? value(field(learnerId, 'payingGuardianAccountId'))
          : undefined,
        termsVersion: payAfter ? value(field(learnerId, 'termsVersion')) : undefined,
        ...(past
          ? {
              pastLessonsPayment: value(
                field(learnerId, 'pastLessonsPayment'),
              ) as PastLessonsPayment,
            }
          : {}),
      });
    }
    check.setProblem('');
    return { value, list };
  }

  function buildPreview(): PreviewPastLessonsPayload | null {
    const read = answers();
    if (!read) return null;
    if (read.list.some((student) => !student.billingFamilyId)) {
      check.setProblem('Choose the billing family first.');
      return null;
    }
    return {
      billingStartDate: start,
      regularBillingFrom: regular || undefined,
      pastPaymentsReviewed: read.value('pastPaymentsReviewed') === 'on',
      students: read.list.map((student) => ({
        learnerProfileId: student.learnerProfileId!,
        billingFamilyId: student.billingFamilyId,
        pastLessonsPayment: student.pastLessonsPayment ?? 'bill',
        openingCreditMinor: student.openingCreditMinor,
        openingCreditReference: student.openingCreditReference,
      })),
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter in a field submits too: a past start is checked before it is saved.
    if (past && !check.cleared) {
      void check.check(buildPreview);
      return;
    }
    const read = answers();
    if (!read) return;
    const [first, ...others] = read.list;
    onActivate({
      ...first!,
      billingStartDate: start || undefined,
      ...(past
        ? {
            regularBillingFrom: regular || undefined,
            classmates: others.length ? others : undefined,
            pastPaymentsReviewed: read.value('pastPaymentsReviewed') === 'on',
          }
        : {}),
      legacyCollectionClosed: read.value('legacyCollectionClosed') === 'on',
      reason: read.value('reason'),
    });
  }

  return (
    <form
      ref={check.form}
      className="space-y-4"
      onSubmit={submit}
      onChange={check.reset}
      aria-label="Start monthly billing"
    >
      <AdminFieldGroup columns={2}>
        <AdminField
          id={`${id}-start`}
          label="Bill lessons from"
          description="The first lesson the app charges for. It can be before today."
        >
          <Input
            id={`${id}-start`}
            type="date"
            min={today ? earliestBillingStart(today) : undefined}
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </AdminField>
        {past && (
          <AdminField
            id={`${id}-regular`}
            label="Regular billing starts"
            description="From this day the payment option below applies."
          >
            <Input
              id={`${id}-regular`}
              type="date"
              required
              min={today ?? undefined}
              value={regular}
              onChange={(event) => setRegular(event.target.value)}
            />
          </AdminField>
        )}
      </AdminFieldGroup>
      {past && classmates.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Every student of this class starts together, so each lesson is split correctly.
        </p>
      )}
      {students.map((student) => (
        <StudentSection
          key={student.learnerProfileId ?? 'none'}
          name={student.learnerName}
          grouped={students.length > 1}
        >
          <StudentFields classroom={student} lookups={lookups} past={past} />
        </StudentSection>
      ))}
      <ConfirmFields id={id} past={past} start={start} linkPayment={check.linkPayment} />
      <CheckAndSubmit
        past={past}
        check={check}
        onCheck={() => void check.check(buildPreview)}
        busy={busy}
        submitLabel="Start monthly billing"
        onCancel={onCancel}
      />
    </form>
  );
}

/** Moves the first day billed of an activated classroom back (ADR-045 §8). */
export function EarlierLessonsForm({
  classroom,
  today,
  busy,
  onPreview,
  onSave,
  onCancel,
}: {
  classroom: ActivatedClassroomVM;
  today: string;
  busy: boolean;
  onPreview: Preview;
  onSave: (input: AddEarlierLessonsPayload) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [start, setStart] = useState('');
  const check = usePastCheck(onPreview);

  function build(): PreviewPastLessonsPayload | null {
    const value = reader(check.form.current!);
    if (!start) {
      check.setProblem('Choose the first day to bill.');
      return null;
    }
    const students = [];
    for (const student of classroom.students) {
      const credit = creditFields(value, student.learnerProfileId, student.currency);
      if (!credit) {
        check.setProblem(CREDIT_PROBLEM);
        return null;
      }
      students.push({
        ...credit,
        learnerProfileId: student.learnerProfileId,
        billingFamilyId: student.billingFamilyId,
        pastLessonsPayment: value(
          field(student.learnerProfileId, 'pastLessonsPayment'),
        ) as PastLessonsPayment,
      });
    }
    check.setProblem('');
    return {
      billingStartDate: start,
      pastPaymentsReviewed: value('pastPaymentsReviewed') === 'on',
      students,
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check.cleared) {
      void check.check(build);
      return;
    }
    const input = build();
    if (!input) return;
    const value = reader(event.currentTarget);
    onSave({
      ...input,
      legacyCollectionClosed: value('legacyCollectionClosed') === 'on',
      reason: value('reason'),
    });
  }

  return (
    <form
      ref={check.form}
      className="space-y-4"
      onSubmit={submit}
      onChange={check.reset}
      aria-label="Bring in earlier lessons"
    >
      <AdminFieldGroup columns={2}>
        <AdminField
          id={`${id}-start`}
          label="Bill lessons from"
          required
          description={`Billed from ${classroom.billingStartDate} now.`}
        >
          <Input
            id={`${id}-start`}
            type="date"
            required
            min={earliestBillingStart(today)}
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </AdminField>
      </AdminFieldGroup>
      {classroom.students.map((student) => (
        <StudentSection
          key={student.learnerProfileId}
          name={student.learnerName}
          grouped={classroom.students.length > 1}
        >
          <PastPaymentFields
            id={`${id}-${student.learnerProfileId}`}
            learnerId={student.learnerProfileId}
            currency={student.currency}
            past
            defaultPayment={student.pastLessonsPayment ?? 'bill'}
          />
        </StudentSection>
      ))}
      <ConfirmFields
        id={id}
        past
        start={start || 'this date'}
        linkPayment={check.linkPayment}
      />
      <CheckAndSubmit
        past
        check={check}
        onCheck={() => void check.check(build)}
        busy={busy}
        submitLabel="Bring in these lessons"
        onCancel={onCancel}
      />
    </form>
  );
}
