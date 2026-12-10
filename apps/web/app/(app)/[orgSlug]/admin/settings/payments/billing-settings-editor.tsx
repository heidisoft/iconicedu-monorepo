'use client';

import * as React from 'react';
import type {
  BillingSettingsOverviewVM,
  EffectiveRowVM,
  StripeTaxSyncPayload,
  StripeTaxSyncResultVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  FieldLegend,
  FieldSet,
} from '@iconicedu/ui-web';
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
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { BillingSection } from './payment-settings-sections';

/**
 * Staff billing settings (TASK-027): tenant billing rules, class offerings,
 * subject rates and margins, tutor rate bounds, discounts, tax and receipt
 * identity. Every change is a new effective-dated version with a reason; the
 * API checks the billing permission and records an audit entry.
 *
 * Money is entered in major units and sent as minor units (x100), and
 * percentages are sent as basis points (x100). Currencies without two minor
 * digits are not supported by this screen yet.
 */

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; data: BillingSettingsOverviewVM }
  | { kind: 'error'; message: string };

type Fields = Record<string, string | string[]>;

const toMinor = (value: string) => Math.round(Number(value) * 100);
const toBasisPoints = (value: string) => Math.round(Number(value) * 100);
const fromMinor = (minor: number) => (minor / 100).toFixed(2);
const percentLabel = (basisPoints: number) => `${basisPoints / 100}%`;
const optionalInt = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : Number(value);
const optionalMinor = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : toMinor(value);
const optionalMajor = (minor: number | undefined) =>
  minor === undefined ? undefined : fromMinor(minor);

function readFields(form: HTMLFormElement): Fields {
  const fields: Fields = {};
  const data = new FormData(form);
  for (const key of new Set(data.keys())) {
    const values = data.getAll(key).map(String);
    fields[key] = values.length > 1 || key.endsWith('[]') ? values : values[0]!;
  }
  return fields;
}

const text = (fields: Fields, key: string) => {
  const value = fields[key];
  return typeof value === 'string' ? value.trim() : '';
};

function Field({
  label,
  name,
  type = 'text',
  defaultValue,
  required,
  step,
  placeholder,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  required?: boolean;
  step?: string;
  placeholder?: string;
}) {
  const id = React.useId();
  return (
    <AdminField id={id} label={label} required={required}>
      <Input
        id={id}
        name={name}
        type={type}
        step={step}
        placeholder={placeholder}
        defaultValue={defaultValue}
        required={required}
      />
    </AdminField>
  );
}

function Select({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: Array<{ value: string; label: string }>;
  defaultValue?: string;
}) {
  const id = React.useId();
  return (
    <AdminField id={id} label={label}>
      <AdminNativeSelect id={id} name={name} defaultValue={defaultValue}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </AdminNativeSelect>
    </AdminField>
  );
}

function Check({
  label,
  name,
  value = 'true',
  defaultChecked,
}: {
  label: string;
  name: string;
  value?: string;
  defaultChecked?: boolean;
}) {
  const id = React.useId();
  return (
    <AdminToggleField id={id} label={label}>
      <AdminNativeCheckbox
        id={id}
        name={name}
        value={value}
        defaultChecked={defaultChecked}
      />
    </AdminToggleField>
  );
}

function Rows<T extends EffectiveRowVM>({
  rows,
  describe,
  empty,
}: {
  rows: T[];
  describe: (row: T) => string;
  empty: string;
}) {
  if (!rows.length) return <p className="text-muted-foreground text-sm">{empty}</p>;
  return (
    <ul className="grid gap-1 text-sm">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center gap-2">
          <Badge variant={row.current ? 'default' : 'secondary'}>
            {row.current ? 'In effect' : `From ${row.effectiveFrom}`}
          </Badge>
          <span>{describe(row)}</span>
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  description,
  submitLabel,
  onSubmit,
  current,
  children,
  today,
}: {
  title: string;
  description: string;
  submitLabel: string;
  /** Resolves to a message to show instead of the default "Saved". */
  onSubmit: (fields: Fields) => Promise<void | string>;
  current: React.ReactNode;
  children: React.ReactNode;
  today: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(
    null,
  );
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage(null);
    try {
      const saved = await onSubmit(readFields(form));
      setMessage({
        ok: true,
        text: saved || 'Saved. The change applies from its effective date.',
      });
    } catch (error) {
      setMessage({
        ok: false,
        text:
          error instanceof Error && error.message
            ? error.message
            : 'Could not save this change.',
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {current}
        <form className="space-y-4" onSubmit={submit} aria-label={title}>
          <AdminFieldGroup columns={2}>
            {children}
            <Field
              label="Effective from"
              name="effectiveFrom"
              type="date"
              defaultValue={today}
              required
            />
            <Field label="Reason for the change" name="reason" required />
          </AdminFieldGroup>
          <AdminFormStatus
            error={message && !message.ok ? message.text : null}
            notice={message?.ok ? message.text : null}
          />
          <AdminFormActions>
            <AdminSubmitButton pending={busy}>{submitLabel}</AdminSubmitButton>
          </AdminFormActions>
        </form>
      </CardContent>
    </Card>
  );
}

export function BillingSettingsEditor({
  orgId,
  section,
  stripeTax = false,
}: {
  orgId: string;
  section: BillingSection;
  /** ADR-009: offer taking the tax rate from Stripe Tax (the `enable-stripe-tax` flag). */
  stripeTax?: boolean;
}) {
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const base = `/billing/${encodeURIComponent(orgId)}`;

  const refresh = React.useCallback(async () => {
    try {
      const api = createApiClient(createSupabaseBrowserClient());
      const data = await api.get<BillingSettingsOverviewVM>(
        `${base}/settings/overview`,
        undefined,
        { cache: 'no-store' },
      );
      setLoad({ kind: 'ready', data });
    } catch {
      setLoad({
        kind: 'error',
        message: 'Could not load billing settings. You need the billing permission.',
      });
    }
  }, [base]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  if (load.kind === 'loading')
    return <p className="text-muted-foreground text-sm">Loading billing settings…</p>;
  if (load.kind === 'error') return <p role="alert">{load.message}</p>;

  const { data } = load;
  const currency = data.currency ?? 'USD';
  const subjectName = (id: string | null) =>
    id ? (data.subjects.find((subject) => subject.id === id)?.name ?? 'Subject') : null;
  const familyName = (id: string | null) =>
    data.families.find((family) => family.id === id)?.name ?? 'Family';
  const subjectOptions = data.subjects.map((subject) => ({
    value: subject.id,
    label: subject.name,
  }));
  const currentSettings = data.settings.find((row) => row.current) ?? data.settings[0];

  async function publish(path: string, body: Record<string, unknown>) {
    const api = createApiClient(createSupabaseBrowserClient());
    await api.post(`${base}${path}`, body);
    await refresh();
  }
  const dated = (fields: Fields) => ({
    effectiveFrom: text(fields, 'effectiveFrom'),
    reason: text(fields, 'reason'),
  });
  const amountOf = (fields: Fields, unit: string) =>
    unit === 'percentage'
      ? toBasisPoints(text(fields, 'amount'))
      : toMinor(text(fields, 'amount'));
  const adjustment = (unit: string | null, amount: number) =>
    unit === 'percentage' ? percentLabel(amount) : `${currency} ${fromMinor(amount)}`;

  return (
    <div className="grid gap-6">
      {section === 'billing' && (
        <Section
          title="Billing settings"
          description="Currency, billing timezone, notice, due and grace periods, month-end review, and the limits families add credit and auto-reload within."
          submitLabel="Publish billing settings"
          today={data.today}
          current={
            <Rows
              rows={data.settings}
              empty="No billing settings yet. Booking stays closed until you publish them."
              describe={(row) =>
                `${row.currency}, ${row.billingTimezone}; notice ${row.noticeWindowDays} days, due ${row.dueWindowDays} days, grace ${row.gracePeriodDays} days, month end: ${row.monthEndReview === 'auto_send' ? 'send automatically' : 'staff review'}`
              }
            />
          }
          onSubmit={(fields) =>
            publish('/settings', {
              ...dated(fields),
              currency: text(fields, 'currency').toUpperCase(),
              billingTimezone: text(fields, 'billingTimezone'),
              noticeWindowDays: optionalInt(text(fields, 'noticeWindowDays')),
              completionCutoffDays: optionalInt(text(fields, 'completionCutoffDays')),
              dueWindowDays: optionalInt(text(fields, 'dueWindowDays')),
              gracePeriodDays: optionalInt(text(fields, 'gracePeriodDays')),
              refundTargetBusinessDays: optionalInt(
                text(fields, 'refundTargetBusinessDays'),
              ),
              newClassNoticeDays: optionalInt(text(fields, 'newClassNoticeDays')),
              monthEndReview: text(fields, 'monthEndReview'),
              creditTopUpMinMinor: optionalMinor(text(fields, 'creditTopUpMin')),
              creditTopUpMaxMinor: optionalMinor(text(fields, 'creditTopUpMax')),
              autoReloadWeeklyCapMaxMinor: optionalMinor(
                text(fields, 'autoReloadWeeklyCapMax'),
              ),
              autoReloadMaxPerDay: optionalInt(text(fields, 'autoReloadMaxPerDay')),
            })
          }
        >
          <Field
            label="Currency"
            name="currency"
            defaultValue={currentSettings?.currency ?? 'USD'}
            required
          />
          <Field
            label="Billing timezone"
            name="billingTimezone"
            defaultValue={currentSettings?.billingTimezone ?? 'UTC'}
            required
          />
          <Field
            label="Price change notice (days)"
            name="noticeWindowDays"
            type="number"
            defaultValue={currentSettings?.noticeWindowDays}
          />
          <Field
            label="Completion cutoff (days)"
            name="completionCutoffDays"
            type="number"
            defaultValue={currentSettings?.completionCutoffDays}
          />
          <Field
            label="Due window (days)"
            name="dueWindowDays"
            type="number"
            defaultValue={currentSettings?.dueWindowDays}
          />
          <Field
            label="Grace period (days)"
            name="gracePeriodDays"
            type="number"
            defaultValue={currentSettings?.gracePeriodDays}
          />
          <Field
            label="Refund target (business days)"
            name="refundTargetBusinessDays"
            type="number"
            defaultValue={currentSettings?.refundTargetBusinessDays}
          />
          <Field
            label="New class notice (days)"
            name="newClassNoticeDays"
            type="number"
            defaultValue={currentSettings?.newClassNoticeDays}
          />
          <Select
            label="Month-end bills"
            name="monthEndReview"
            defaultValue={currentSettings?.monthEndReview ?? 'staff_review'}
            options={[
              { value: 'staff_review', label: 'Staff review before sending' },
              { value: 'auto_send', label: 'Send automatically' },
            ]}
          />
          <Field
            label="Smallest credit top-up"
            name="creditTopUpMin"
            type="number"
            step="0.01"
            defaultValue={optionalMajor(currentSettings?.creditTopUpMinMinor)}
          />
          <Field
            label="Largest credit top-up"
            name="creditTopUpMax"
            type="number"
            step="0.01"
            defaultValue={optionalMajor(currentSettings?.creditTopUpMaxMinor)}
          />
          <Field
            label="Highest weekly auto-reload maximum"
            name="autoReloadWeeklyCapMax"
            type="number"
            step="0.01"
            defaultValue={optionalMajor(currentSettings?.autoReloadWeeklyCapMaxMinor)}
          />
          <Field
            label="Auto-reloads a day (1 to 5)"
            name="autoReloadMaxPerDay"
            type="number"
            defaultValue={currentSettings?.autoReloadMaxPerDay}
          />
        </Section>
      )}

      {section === 'offerings' && (
        <Section
          title="Class offerings"
          description="Lesson length, booking options and first purchases, for every subject or one subject."
          submitLabel="Publish offering"
          today={data.today}
          current={
            <Rows
              rows={data.offerings}
              empty="No class offerings yet."
              describe={(row) =>
                `${subjectName(row.subjectId) ?? 'All subjects'}: ${row.durationMinutes} min lessons, ${row.defaultPaymentOption === 'lesson_credit' ? 'lesson credit' : 'pay after'}, first purchase ${row.defaultFirstPurchase.split('_').join(' ')}${row.trialEnabled ? `, trial ${row.trialPriceMinor ? fromMinor(row.trialPriceMinor) : 'free'}` : ''}`
              }
            />
          }
          onSubmit={(fields) => {
            const allowed = ([] as string[]).concat(
              fields['allowedFirstPurchases[]'] ?? [],
            );
            const trialPrice = text(fields, 'trialPrice');
            return publish('/settings/offerings', {
              ...dated(fields),
              subjectId: text(fields, 'subjectId') || undefined,
              durationMinutes: Number(text(fields, 'durationMinutes')),
              baseMinutes: Number(text(fields, 'baseMinutes')),
              defaultPaymentOption: text(fields, 'defaultPaymentOption'),
              allowedFirstPurchases: allowed,
              defaultFirstPurchase: text(fields, 'defaultFirstPurchase'),
              firstPurchaseLessonCount: allowed.includes('lesson_count')
                ? optionalInt(text(fields, 'firstPurchaseLessonCount'))
                : undefined,
              meetingProvider: text(fields, 'meetingProvider'),
              trialEnabled: text(fields, 'trialEnabled') === 'true',
              trialPriceMinor:
                text(fields, 'trialEnabled') === 'true' && trialPrice
                  ? toMinor(trialPrice)
                  : undefined,
            });
          }}
        >
          <Select
            label="Subject"
            name="subjectId"
            options={[{ value: '', label: 'All subjects' }, ...subjectOptions]}
          />
          <Field
            label="Lesson length (minutes)"
            name="durationMinutes"
            type="number"
            defaultValue={60}
            required
          />
          <Field
            label="Rate is per (minutes)"
            name="baseMinutes"
            type="number"
            defaultValue={60}
            required
          />
          <Select
            label="Default payment option"
            name="defaultPaymentOption"
            options={[
              { value: 'lesson_credit', label: 'Lesson credit' },
              { value: 'pay_after', label: 'Pay after lessons' },
            ]}
          />
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Allowed first purchases</FieldLegend>
            <Check
              label="First lesson"
              name="allowedFirstPurchases[]"
              value="first_lesson"
              defaultChecked
            />
            <Check
              label="Rest of month"
              name="allowedFirstPurchases[]"
              value="rest_of_month"
              defaultChecked
            />
            <Check
              label="This and next month"
              name="allowedFirstPurchases[]"
              value="this_and_next_month"
            />
            <Check
              label="Set number of lessons"
              name="allowedFirstPurchases[]"
              value="lesson_count"
            />
          </FieldSet>
          <Select
            label="Default first purchase"
            name="defaultFirstPurchase"
            options={[
              { value: 'rest_of_month', label: 'Rest of month' },
              { value: 'first_lesson', label: 'First lesson' },
              { value: 'this_and_next_month', label: 'This and next month' },
              { value: 'lesson_count', label: 'Set number of lessons' },
            ]}
          />
          <Field
            label="Lessons in the set number"
            name="firstPurchaseLessonCount"
            type="number"
          />
          <Select
            label="Meeting provider"
            name="meetingProvider"
            options={[
              { value: 'daily', label: 'Daily' },
              { value: 'zoom', label: 'Zoom' },
            ]}
          />
          <Check label="Offer a trial lesson" name="trialEnabled" />
          <Field
            label={`Trial price (${currency}, empty for free)`}
            name="trialPrice"
            type="number"
            step="0.01"
          />
        </Section>
      )}

      {section === 'rates' && (
        <Section
          title="Rates and margins"
          description="Subject default tutor rates, and the academy margin for the organization or one subject. Families pay tutor rate + margin − discounts, then tax."
          submitLabel="Publish rate or margin"
          today={data.today}
          current={
            <Rows
              rows={data.pricingDefaults}
              empty="No subject rates or margins yet."
              describe={(row) =>
                `${row.kind === 'organization_margin' ? 'Organization margin' : `${subjectName(row.subjectId)} ${row.kind === 'subject_rate' ? 'tutor rate' : 'margin'}`}: ${adjustment(row.marginUnit, row.amount)}`
              }
            />
          }
          onSubmit={(fields) => {
            const kind = text(fields, 'kind');
            const unit = kind === 'subject_rate' ? 'fixed' : text(fields, 'unit');
            return publish('/pricing/defaults', {
              ...dated(fields),
              currency,
              kind,
              subjectId:
                kind === 'organization_margin' ? undefined : text(fields, 'subjectId'),
              marginUnit: kind === 'subject_rate' ? undefined : unit,
              amount: amountOf(fields, unit),
            });
          }}
        >
          <Select
            label="Setting"
            name="kind"
            options={[
              { value: 'subject_rate', label: 'Subject tutor rate' },
              { value: 'subject_margin', label: 'Subject margin' },
              { value: 'organization_margin', label: 'Organization margin' },
            ]}
          />
          <Select label="Subject" name="subjectId" options={subjectOptions} />
          <Select
            label="Margin unit"
            name="unit"
            options={[
              { value: 'fixed', label: `Fixed (${currency})` },
              { value: 'percentage', label: 'Percentage of tutor pay' },
            ]}
          />
          <Field label="Amount" name="amount" type="number" step="0.01" required />
        </Section>
      )}

      {section === 'rates' && (
        <Section
          title="Tutor rate bounds"
          description="The lowest and highest rate tutors may set, and whether staff approve them."
          submitLabel="Publish rate bounds"
          today={data.today}
          current={
            <Rows
              rows={data.rateBounds}
              empty="No rate bounds yet."
              describe={(row) =>
                `${row.currency} ${fromMinor(row.minimum)}–${fromMinor(row.maximum)}; tutors ${row.allowTutorSubmission ? 'may' : 'may not'} set rates${row.requireStaffApproval ? ', staff approve' : ''}`
              }
            />
          }
          onSubmit={(fields) =>
            publish('/pricing/rate-bounds', {
              ...dated(fields),
              currency,
              minimum: toMinor(text(fields, 'minimum')),
              maximum: toMinor(text(fields, 'maximum')),
              allowTutorSubmission: text(fields, 'allowTutorSubmission') === 'true',
              requireStaffApproval: text(fields, 'requireStaffApproval') === 'true',
            })
          }
        >
          <Field label="Minimum rate" name="minimum" type="number" step="0.01" required />
          <Field label="Maximum rate" name="maximum" type="number" step="0.01" required />
          <Check label="Tutors may set their own rate" name="allowTutorSubmission" />
          <Check
            label="Staff approve tutor rates"
            name="requireStaffApproval"
            defaultChecked
          />
        </Section>
      )}

      {section === 'discounts' && (
        <Section
          title="Discounts"
          description="Come out of the academy margin and never reduce tutor pay. Apply to existing classrooms from the effective date. Enter 0 to end a discount."
          submitLabel="Publish discount"
          today={data.today}
          current={
            <Rows
              rows={data.discounts}
              empty="No discounts."
              describe={(row) =>
                `${row.label ?? 'Discount'} (${row.scope === 'organization' ? 'everyone' : row.scope === 'subject' ? subjectName(row.scopeId) : row.scope === 'family' ? familyName(row.scopeId) : `classroom ${row.scopeId}`}): ${row.amount === 0 ? 'ended' : adjustment(row.unit, row.amount)}`
              }
            />
          }
          onSubmit={(fields) => {
            const scope = text(fields, 'scope');
            const unit = text(fields, 'unit');
            const scopeId =
              scope === 'subject'
                ? text(fields, 'subjectId')
                : scope === 'family'
                  ? text(fields, 'familyId')
                  : scope === 'classroom'
                    ? text(fields, 'classroomId')
                    : undefined;
            return publish('/pricing/discounts', {
              ...dated(fields),
              currency,
              scope,
              scopeId,
              unit,
              amount: amountOf(fields, unit),
              label: text(fields, 'label') || undefined,
            });
          }}
        >
          <Select
            label="Applies to"
            name="scope"
            options={[
              { value: 'family', label: 'One family (sibling, scholarship)' },
              { value: 'classroom', label: 'One classroom' },
              { value: 'subject', label: 'One subject' },
              { value: 'organization', label: 'Everyone' },
            ]}
          />
          <Select
            label="Family"
            name="familyId"
            options={data.families.map((family) => ({
              value: family.id,
              label: family.name,
            }))}
          />
          <Select label="Subject" name="subjectId" options={subjectOptions} />
          <Field label="Classroom ID" name="classroomId" />
          <Select
            label="Discount type"
            name="unit"
            options={[
              { value: 'percentage', label: 'Percentage of the lesson price' },
              { value: 'fixed', label: `Fixed per lesson (${currency})` },
            ]}
          />
          <Field label="Amount" name="amount" type="number" step="0.01" required />
          <Field
            label="Shown to families as"
            name="label"
            placeholder="Sibling discount"
          />
        </Section>
      )}

      {section === 'tax' && (
        <Section
          title="Tax"
          description="Worked out per lesson and rounded to the nearest cent. Inclusive prices already contain the tax; otherwise tax is added on top. A 0% rate means no tax."
          submitLabel="Publish tax rate"
          today={data.today}
          current={
            <Rows
              rows={data.taxRates}
              empty="No tax."
              describe={(row) =>
                `${
                  row.basisPoints === 0
                    ? 'No tax'
                    : `${row.label} ${percentLabel(row.basisPoints)}, ${row.inclusive ? 'included in prices' : 'added to prices'}`
                }${row.source === 'stripe' ? ' (from Stripe Tax)' : ''}`
              }
            />
          }
          onSubmit={(fields) =>
            publish('/pricing/tax', {
              ...dated(fields),
              currency,
              basisPoints: toBasisPoints(text(fields, 'rate')),
              inclusive: text(fields, 'inclusive') === 'true',
              label: text(fields, 'label'),
            })
          }
        >
          <Field label="Tax name" name="label" defaultValue="Tax" required />
          <Field label="Rate (%)" name="rate" type="number" step="0.01" required />
          <Check label="Prices include tax" name="inclusive" />
        </Section>
      )}

      {section === 'tax' && stripeTax && (
        <Section
          title="Use Stripe Tax"
          description="Stripe Tax works out the rate from the registrations, head office and default tax code in your Stripe Dashboard. It is checked once and published as your tax rate from the date you choose, and again whenever you press the button. Families are taxed at your head office's rate."
          submitLabel="Get rate from Stripe"
          today={data.today}
          current={null}
          onSubmit={async (fields) => {
            const api = createApiClient(createSupabaseBrowserClient());
            const body: StripeTaxSyncPayload = {
              ...dated(fields),
              currency,
              inclusive: text(fields, 'inclusive') === 'true',
            };
            const result = await api.post<StripeTaxSyncResultVM>(
              `${base}/pricing/tax/stripe-sync`,
              body,
            );
            await refresh();
            const rate = `${result.label} ${percentLabel(result.basisPoints)}`;
            return result.published
              ? `Published ${rate} from Stripe Tax, from ${result.effectiveFrom}.`
              : `Stripe Tax still gives ${rate}. Nothing changed.`;
          }}
        >
          <Check label="Prices include tax" name="inclusive" />
        </Section>
      )}

      {section === 'receipts' && (
        <Section
          title="Receipts and branding"
          description="The legal name, address, tax ID, support contact and logo on top-ups, bills and receipts. Issued documents keep the details of their issue date."
          submitLabel="Publish receipt details"
          today={data.today}
          current={
            <Rows
              rows={data.receiptIdentities}
              empty="No receipt details yet. Documents show the organization name only."
              describe={(row) =>
                `${row.legalName}, ${row.supportEmail}${row.taxId ? `, tax ID ${row.taxId}` : ''}`
              }
            />
          }
          onSubmit={(fields) =>
            publish('/settings/receipt-identity', {
              ...dated(fields),
              legalName: text(fields, 'legalName'),
              address: text(fields, 'address'),
              taxId: text(fields, 'taxId') || undefined,
              supportEmail: text(fields, 'supportEmail'),
              logoUrl: text(fields, 'logoUrl') || undefined,
            })
          }
        >
          <Field label="Legal name" name="legalName" required />
          <Field label="Address" name="address" required />
          <Field label="Tax ID" name="taxId" />
          <Field label="Support email" name="supportEmail" type="email" required />
          <Field label="Logo URL (https)" name="logoUrl" type="url" />
        </Section>
      )}
    </div>
  );
}
