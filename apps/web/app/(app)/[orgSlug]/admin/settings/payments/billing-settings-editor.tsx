'use client';

import * as React from 'react';
import type {
  BillingSettingsOverviewVM,
  BillingSettingsRowVM,
  ClassOfferingRowVM,
  DiscountRowVM,
  DiscountScopeVM,
  EffectiveRowVM,
  PricingDefaultRowVM,
  ReceiptIdentityRowVM,
  StripeTaxSyncPayload,
  StripeTaxSyncResultVM,
  TaxRateRowVM,
} from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  FieldLegend,
  FieldSet,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { Plus } from 'lucide-react';
import { AdminEditorPanel } from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminRowActions } from '@iconicedu/web/components/admin/admin-row-actions';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  ADMIN_TABLE_CLASS,
  ADMIN_TABLE_HEADER_CLASS,
  ADMIN_TABLE_HEAD_CLASS,
  ADMIN_TABLE_ROW_CLASS,
} from '@iconicedu/web/components/admin/admin-table';
import {
  AdminField,
  AdminFieldGroup,
  AdminFormStatus,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { currencyOptionsWith } from '@iconicedu/utils';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import type { BillingSection } from './payment-settings-sections';
import { ManualFxRatesCard } from './manual-fx-rates-card';
import {
  billingLookupsSource,
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
  type LookupOption,
} from '@iconicedu/web/components/admin/lookup-select';

/**
 * Staff billing settings (TASK-027): tenant billing rules, class offerings,
 * subject rates and margins, discounts, tax and receipt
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
/** A percentage field as basis points; empty keeps the default. */
const optionalBps = (value: string | undefined) =>
  value === undefined || value === '' ? undefined : Math.round(Number(value) * 100);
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
  min,
  placeholder,
  suffix,
}: {
  label: string;
  name: string;
  type?: string;
  defaultValue?: string | number;
  required?: boolean;
  step?: string;
  min?: string;
  placeholder?: string;
  /** A unit shown after the input, e.g. "days" or the currency code. */
  suffix?: string;
}) {
  const id = React.useId();
  const input = (
    <Input
      id={id}
      name={name}
      type={type}
      step={step}
      min={min}
      placeholder={placeholder}
      defaultValue={defaultValue}
      required={required}
      className={suffix ? 'min-w-0 flex-1' : undefined}
    />
  );
  return (
    <AdminField id={id} label={label} required={required}>
      {suffix ? (
        <div className="flex items-center gap-2">
          {input}
          <span className="text-muted-foreground shrink-0 text-sm">{suffix}</span>
        </div>
      ) : (
        input
      )}
    </AdminField>
  );
}

/** Who a discount applies to, then only the matching family, subject or classroom picker. */
function DiscountTarget({
  families,
  subjects,
  classrooms,
  initialScope = 'family',
  initialId,
}: {
  families: LookupOption[];
  subjects: LookupOption[];
  classrooms: LookupOption[] | null;
  /** Filled from the discount being changed. */
  initialScope?: DiscountScopeVM;
  initialId?: string;
}) {
  const id = React.useId();
  const [scope, setScope] = React.useState<string>(initialScope);
  const target = scope === initialScope ? initialId : undefined;
  return (
    <>
      <AdminField id={`${id}-scope`} label="Applies to">
        <AdminNativeSelect
          id={`${id}-scope`}
          name="scope"
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        >
          <option value="family">One family (sibling, scholarship)</option>
          <option value="classroom">One classroom</option>
          <option value="subject">One subject</option>
          <option value="organization">Everyone</option>
        </AdminNativeSelect>
      </AdminField>
      {scope === 'family' && (
        <LookupSelect
          id={`${id}-family`}
          defaultValue={target}
          name="familyId"
          label="Family"
          required
          options={families}
        />
      )}
      {scope === 'subject' && (
        <LookupSelect
          id={`${id}-subject`}
          defaultValue={target}
          name="subjectId"
          label="Subject"
          required
          options={subjects}
        />
      )}
      {scope === 'classroom' && (
        <LookupSelect
          id={`${id}-classroom`}
          defaultValue={target}
          name="classroomId"
          label="Classroom"
          required
          options={classrooms}
        />
      )}
    </>
  );
}

/** Lesson lengths the API accepts (15 to 240 minutes), in 15-minute steps. */
const LESSON_MINUTE_OPTIONS = Array.from({ length: 16 }, (_, index) => {
  const minutes = (index + 1) * 15;
  return { value: String(minutes), label: `${minutes} minutes` };
});

/** A titled group of related fields that spans the form's columns. */
function Group({
  legend,
  description,
  children,
}: {
  legend: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <FieldSet className="gap-3 rounded-xl border border-border/60 p-4 sm:col-span-2">
      <FieldLegend variant="label" className="mb-0">
        {legend}
      </FieldLegend>
      {description ? (
        <p className="text-muted-foreground -mt-1 text-xs">{description}</p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </FieldSet>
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

const PAYMENT_OPTION_LABELS: Record<string, string> = {
  lesson_credit: 'Lesson credit',
  pay_after: 'Pay after lessons',
};

const FIRST_PURCHASE_LABELS: Record<string, string> = {
  first_lesson: 'First lesson',
  rest_of_month: 'Rest of month',
  this_and_next_month: 'This and next month',
  lesson_count: 'Set number of lessons',
};

const PRICING_KIND_LABELS: Record<PricingDefaultRowVM['kind'], string> = {
  subject_rate: 'Subject tutor rate',
  subject_margin: 'Subject margin',
  organization_margin: 'Organization margin',
};

const MEETING_PROVIDER_LABELS: Record<string, string> = { daily: 'Daily', zoom: 'Zoom' };

/** A table column of a settings list. */
type Column<T> = {
  header: string;
  cell: (row: T) => React.ReactNode;
  className?: string;
};

const DIALOG_NOTE =
  'Saved as a new version from the date you choose. Earlier versions stay on record.';

/**
 * The form for one change, in a dialog. Every change carries an effective date and a
 * reason, so they are added here rather than by each section.
 */
function PublishDialog({
  title,
  description = DIALOG_NOTE,
  submitLabel,
  today,
  onSubmit,
  onClose,
  onDone,
  children,
}: {
  title: string;
  description?: string;
  submitLabel: string;
  today: string;
  /** Resolves to a message to show instead of the default "Saved". */
  onSubmit: (fields: Fields) => Promise<void | string>;
  onClose: () => void;
  onDone: (message: string) => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    try {
      const saved = await onSubmit(readFields(form));
      onDone(saved || 'Saved. The change applies from its effective date.');
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : 'Could not save this change.',
      );
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form className="space-y-4" onSubmit={submit} aria-label={title}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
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
          <AdminFormStatus error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <AdminSubmitButton pending={busy}>{submitLabel}</AdminSubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A secondary change made from a section's header, such as taking a rate from Stripe. */
type ExtraAction = {
  label: string;
  title: string;
  description: string;
  submitLabel: string;
  onSubmit: (fields: Fields) => Promise<void | string>;
  fields: React.ReactNode;
};

/**
 * One kind of setting as a list, like the users and classrooms pages: what is in effect
 * and what is scheduled in a table, and a button that adds a change in a dialog. Editing
 * a row opens the same form filled from that row, published as a new version.
 */
function Section<T extends EffectiveRowVM>({
  title,
  description,
  addLabel,
  changeTitle,
  submitLabel,
  rows,
  columns,
  rowName,
  empty,
  newSeed = null,
  onSubmit,
  today,
  extraAction,
  children,
}: {
  title: string;
  description: string;
  /** The add button, e.g. "New offering". */
  addLabel: string;
  /** The dialog title when changing an existing row, e.g. "Change offering". */
  changeTitle: string;
  submitLabel: string;
  rows: T[];
  columns: Column<T>[];
  /** Names a row for the edit button's accessible name. */
  rowName: (row: T) => string;
  empty: string;
  /** Fills a new change's form, e.g. from the settings in effect. */
  newSeed?: T | null;
  onSubmit: (fields: Fields) => Promise<void | string>;
  today: string;
  extraAction?: ExtraAction;
  /** The form fields, filled from the row being changed (or `newSeed`). */
  children: (seed: T | null) => React.ReactNode;
}) {
  const [editing, setEditing] = React.useState<{ row: T | null } | null>(null);
  const [extraOpen, setExtraOpen] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const done = (message: string) => {
    setEditing(null);
    setExtraOpen(false);
    setNotice(message);
  };

  return (
    <AdminEditorPanel
      title={title}
      description={description}
      actions={
        <>
          {extraAction && (
            <Button size="sm" variant="outline" onClick={() => setExtraOpen(true)}>
              {extraAction.label}
            </Button>
          )}
          <Button size="sm" onClick={() => setEditing({ row: null })}>
            <Plus className="size-4" aria-hidden />
            {addLabel}
          </Button>
        </>
      }
    >
      <AdminFormStatus notice={notice} />
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-6 py-10 text-center">
          <p className="text-muted-foreground text-sm">{empty}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table className={ADMIN_TABLE_CLASS} aria-label={title}>
            <TableHeader className={ADMIN_TABLE_HEADER_CLASS}>
              <TableRow>
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pl-6')}>
                  Status
                </TableHead>
                {columns.map((column) => (
                  <TableHead
                    key={column.header}
                    className={cn(ADMIN_TABLE_HEAD_CLASS, column.className)}
                  >
                    {column.header}
                  </TableHead>
                ))}
                <TableHead className={cn(ADMIN_TABLE_HEAD_CLASS, 'pr-6 text-right')}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className={ADMIN_TABLE_ROW_CLASS}>
                  <TableCell className="py-3 pl-6">
                    <Badge variant={row.current ? 'default' : 'secondary'}>
                      {row.current ? 'In effect' : `From ${row.effectiveFrom}`}
                    </Badge>
                  </TableCell>
                  {columns.map((column) => (
                    <TableCell key={column.header} className={column.className}>
                      {column.cell(row)}
                    </TableCell>
                  ))}
                  <TableCell className="pr-6">
                    <AdminRowActions
                      name={rowName(row)}
                      editTitle="Change, starting from this version"
                      onEdit={() => setEditing({ row })}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editing && (
        <PublishDialog
          title={editing.row ? changeTitle : addLabel}
          submitLabel={submitLabel}
          today={today}
          onSubmit={onSubmit}
          onClose={() => setEditing(null)}
          onDone={done}
        >
          {children(editing.row ?? newSeed)}
        </PublishDialog>
      )}
      {extraAction && extraOpen && (
        <PublishDialog
          title={extraAction.title}
          description={extraAction.description}
          submitLabel={extraAction.submitLabel}
          today={today}
          onSubmit={extraAction.onSubmit}
          onClose={() => setExtraOpen(false)}
          onDone={done}
        >
          {extraAction.fields}
        </PublishDialog>
      )}
    </AdminEditorPanel>
  );
}

const muted = (value: React.ReactNode) => (
  <span className="text-muted-foreground">{value}</span>
);

export function BillingSettingsEditor({
  orgId,
  section,
  stripeTax = false,
  trialsRetired = false,
}: {
  orgId: string;
  section: BillingSection;
  /** ADR-009: offer taking the tax rate from Stripe Tax. */
  stripeTax?: boolean;
  /** ADR-017: introductory offers are on, so new trials are not offered. */
  trialsRetired?: boolean;
}) {
  const [load, setLoad] = React.useState<Load>({ kind: 'loading' });
  const lookups = useBillingLookups(billingLookupsSource(orgId));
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
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading billing settings…</span>
        <AdminListSkeleton rows={4} columns={4} />
      </div>
    );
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
  const amountInput = (unit: string | null, amount: number) =>
    unit === 'percentage' ? String(amount / 100) : fromMinor(amount);
  const discountTarget = (row: DiscountRowVM) =>
    row.scope === 'organization'
      ? 'Everyone'
      : row.scope === 'subject'
        ? (subjectName(row.scopeId) ?? 'Subject')
        : row.scope === 'family'
          ? familyName(row.scopeId)
          : lookupName(lookupOptions.classrooms(lookups), row.scopeId ?? '');

  return (
    <div className="grid gap-8">
      {section === 'billing' && (
        <Section<BillingSettingsRowVM>
          title="Billing settings"
          description="Currency, billing timezone, notice, due and grace periods, month-end review, and the limits families add credit and auto-reload within."
          addLabel={currentSettings ? 'Change settings' : 'Set up billing'}
          changeTitle="Change billing settings"
          submitLabel="Publish billing settings"
          today={data.today}
          rows={data.settings}
          newSeed={currentSettings ?? null}
          rowName={(row) => `billing settings from ${row.effectiveFrom}`}
          empty="No billing settings yet. Booking stays closed until you publish them."
          columns={[
            { header: 'Currency', cell: (row) => row.currency },
            { header: 'Timezone', cell: (row) => row.billingTimezone },
            {
              header: 'Deadlines',
              cell: (row) =>
                `Notice ${row.noticeWindowDays} d · due ${row.dueWindowDays} d · grace ${row.gracePeriodDays} d`,
            },
            {
              header: 'Month end',
              cell: (row) =>
                row.monthEndReview === 'auto_send'
                  ? 'Send automatically'
                  : 'Staff review',
            },
            {
              header: 'Checkout',
              cell: (row) =>
                row.adaptivePricing ? 'Local currency' : muted('Billing currency'),
            },
          ]}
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
              rateChangeNoticeDays: optionalInt(text(fields, 'rateChangeNoticeDays')),
              monthEndReview: text(fields, 'monthEndReview'),
              creditTopUpMinMinor: optionalMinor(text(fields, 'creditTopUpMin')),
              creditTopUpMaxMinor: optionalMinor(text(fields, 'creditTopUpMax')),
              autoReloadWeeklyCapMaxMinor: optionalMinor(
                text(fields, 'autoReloadWeeklyCapMax'),
              ),
              autoReloadMaxPerDay: optionalInt(text(fields, 'autoReloadMaxPerDay')),
              adaptivePricing: text(fields, 'adaptivePricing') === 'true',
            })
          }
        >
          {(seed) => (
            <>
              <Group
                legend="Currency and time"
                description="The currency every price, bill and payout uses, and the timezone billing days are counted in."
              >
                <Select
                  label="Currency"
                  name="currency"
                  options={currencyOptionsWith(seed?.currency ?? 'USD')}
                  defaultValue={seed?.currency ?? 'USD'}
                />
                <Select
                  label="Billing timezone"
                  name="billingTimezone"
                  options={timezoneOptionsWith(seed?.billingTimezone ?? 'UTC')}
                  defaultValue={seed?.billingTimezone ?? 'UTC'}
                />
              </Group>
              <Group
                legend="Notice and deadlines"
                description="In days. Leave a field empty to keep the default. Rate increase notice is how long families hear before the price of a class they already take goes up: 30 is a good start, and 0 (the default) turns it off."
              >
                <Field
                  label="Top-up notice"
                  name="noticeWindowDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.noticeWindowDays}
                />
                <Field
                  label="New class notice"
                  name="newClassNoticeDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.newClassNoticeDays}
                />
                <Field
                  label="Rate increase notice"
                  name="rateChangeNoticeDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.rateChangeNoticeDays}
                />
                <Field
                  label="Completion cutoff"
                  name="completionCutoffDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.completionCutoffDays}
                />
                <Field
                  label="Refund target"
                  name="refundTargetBusinessDays"
                  type="number"
                  min="1"
                  suffix="business days"
                  defaultValue={seed?.refundTargetBusinessDays}
                />
              </Group>
              <Group legend="Bills and payments">
                <Field
                  label="Due window"
                  name="dueWindowDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.dueWindowDays}
                />
                <Field
                  label="Grace period"
                  name="gracePeriodDays"
                  type="number"
                  min="0"
                  suffix="days"
                  defaultValue={seed?.gracePeriodDays}
                />
                <Select
                  label="Month-end bills"
                  name="monthEndReview"
                  defaultValue={seed?.monthEndReview ?? 'staff_review'}
                  options={[
                    { value: 'staff_review', label: 'Staff review before sending' },
                    { value: 'auto_send', label: 'Send automatically' },
                  ]}
                />
              </Group>
              <Group
                legend="Family credit"
                description="Limits for adding credit and auto-reload, in the billing currency."
              >
                <Field
                  label="Smallest credit top-up"
                  name="creditTopUpMin"
                  type="number"
                  step="0.01"
                  min="0"
                  suffix={seed?.currency ?? 'USD'}
                  defaultValue={optionalMajor(seed?.creditTopUpMinMinor)}
                />
                <Field
                  label="Largest credit top-up"
                  name="creditTopUpMax"
                  type="number"
                  step="0.01"
                  min="0"
                  suffix={seed?.currency ?? 'USD'}
                  defaultValue={optionalMajor(seed?.creditTopUpMaxMinor)}
                />
                <Field
                  label="Highest weekly auto-reload maximum"
                  name="autoReloadWeeklyCapMax"
                  type="number"
                  step="0.01"
                  min="0"
                  suffix={seed?.currency ?? 'USD'}
                  defaultValue={optionalMajor(seed?.autoReloadWeeklyCapMaxMinor)}
                />
                <Select
                  label="Auto-reloads a day"
                  name="autoReloadMaxPerDay"
                  defaultValue={String(seed?.autoReloadMaxPerDay ?? 1)}
                  options={[1, 2, 3, 4, 5].map((count) => ({
                    value: String(count),
                    label: count === 1 ? '1 a day' : `${count} a day`,
                  }))}
                />
              </Group>
              <Group legend="Checkout">
                <Check
                  label="Let families pay in their local currency at Stripe checkout (Stripe Adaptive Pricing; the family pays the conversion fee, and you're still paid in your billing currency)"
                  name="adaptivePricing"
                  defaultChecked={seed?.adaptivePricing ?? false}
                />
              </Group>
            </>
          )}
        </Section>
      )}
      {section === 'billing' && <ManualFxRatesCard orgId={orgId} />}

      {section === 'offerings' && (
        <Section<ClassOfferingRowVM>
          title="Class offerings"
          description="Lesson length, booking options and first purchases, for every subject or one subject."
          addLabel="New offering"
          changeTitle="Change offering"
          submitLabel="Publish offering"
          today={data.today}
          rows={data.offerings}
          rowName={(row) => `${subjectName(row.subjectId) ?? 'All subjects'} offering`}
          empty="No class offerings yet."
          columns={[
            {
              header: 'Subject',
              cell: (row) => (
                <span className="font-medium">
                  {subjectName(row.subjectId) ?? 'All subjects'}
                </span>
              ),
            },
            {
              header: 'Lessons',
              cell: (row) =>
                `${row.durationMinutes} min${row.baseMinutes !== row.durationMinutes ? ` · rate per ${row.baseMinutes} min` : ''}`,
            },
            {
              header: 'Payment',
              cell: (row) =>
                PAYMENT_OPTION_LABELS[row.defaultPaymentOption] ??
                row.defaultPaymentOption,
            },
            {
              header: 'First purchase',
              cell: (row) =>
                FIRST_PURCHASE_LABELS[row.defaultFirstPurchase] ??
                row.defaultFirstPurchase,
            },
            ...(trialsRetired
              ? []
              : [
                  {
                    header: 'Trial',
                    cell: (row: ClassOfferingRowVM) =>
                      row.trialEnabled
                        ? row.trialPriceMinor
                          ? `${currency} ${fromMinor(row.trialPriceMinor)}`
                          : 'Free'
                        : muted('None'),
                  },
                ]),
            {
              header: 'Introductory offer',
              cell: (row) =>
                row.introductoryOffer === 'first_recurring_lesson_free'
                  ? 'First lesson free'
                  : row.introductoryOffer === 'first_week_free'
                    ? 'First week free'
                    : muted('None'),
            },
            {
              header: 'Meetings',
              cell: (row) =>
                row.meetingProvider
                  ? MEETING_PROVIDER_LABELS[row.meetingProvider]
                  : muted('Default'),
            },
          ]}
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
              introductoryOffer: text(fields, 'introductoryOffer') || 'none',
              cancellationCutoffHours: optionalInt(
                text(fields, 'cancellationCutoffHours'),
              ),
              lateCancellationBillable:
                text(fields, 'lateCancellationBillable') === 'true',
              noShowBillable: text(fields, 'noShowBillable') === 'true',
              lateCancelAllowancePerMonth: optionalInt(
                text(fields, 'lateCancelAllowancePerMonth'),
              ),
              lateCancelMakeUpDays: optionalInt(text(fields, 'lateCancelMakeUpDays')),
              familyMoveNoticeHours: optionalInt(text(fields, 'familyMoveNoticeHours')),
              lateCancelTutorShareBps: optionalBps(
                text(fields, 'lateCancelTutorSharePercent'),
              ),
            });
          }}
        >
          {(seed) => {
            const allowed = seed?.allowedFirstPurchases ?? [
              'first_lesson',
              'rest_of_month',
            ];
            return (
              <>
                <Group legend="Lessons">
                  <Select
                    label="Subject"
                    name="subjectId"
                    defaultValue={seed?.subjectId ?? ''}
                    options={[{ value: '', label: 'All subjects' }, ...subjectOptions]}
                  />
                  <Select
                    label="Meeting provider"
                    name="meetingProvider"
                    defaultValue={seed?.meetingProvider ?? 'daily'}
                    options={[
                      { value: 'daily', label: 'Daily' },
                      { value: 'zoom', label: 'Zoom' },
                    ]}
                  />
                  <Select
                    label="Lesson length"
                    name="durationMinutes"
                    defaultValue={String(seed?.durationMinutes ?? 60)}
                    options={LESSON_MINUTE_OPTIONS}
                  />
                  <Select
                    label="Rate is per"
                    name="baseMinutes"
                    defaultValue={String(seed?.baseMinutes ?? 60)}
                    options={LESSON_MINUTE_OPTIONS}
                  />
                </Group>
                <Group
                  legend="Payment and first purchase"
                  description="How families pay, and what they buy when they first book."
                >
                  <Select
                    label="Default payment option"
                    name="defaultPaymentOption"
                    defaultValue={seed?.defaultPaymentOption ?? 'lesson_credit'}
                    options={Object.entries(PAYMENT_OPTION_LABELS).map(
                      ([value, label]) => ({ value, label }),
                    )}
                  />
                  <Select
                    label="Default first purchase"
                    name="defaultFirstPurchase"
                    defaultValue={seed?.defaultFirstPurchase ?? 'rest_of_month'}
                    options={[
                      'rest_of_month',
                      'first_lesson',
                      'this_and_next_month',
                      'lesson_count',
                    ].map((value) => ({ value, label: FIRST_PURCHASE_LABELS[value]! }))}
                  />
                  <FieldSet className="gap-2">
                    <FieldLegend variant="label">Allowed first purchases</FieldLegend>
                    {Object.entries(FIRST_PURCHASE_LABELS).map(([value, label]) => (
                      <Check
                        key={value}
                        label={label}
                        name="allowedFirstPurchases[]"
                        value={value}
                        defaultChecked={allowed.includes(value)}
                      />
                    ))}
                  </FieldSet>
                  <Field
                    label="Lessons in the set number"
                    name="firstPurchaseLessonCount"
                    type="number"
                    min="1"
                    suffix="lessons"
                    defaultValue={seed?.firstPurchaseLessonCount ?? undefined}
                  />
                </Group>
                <Group
                  legend="Cancellations"
                  description="Classes keep the rules they were booked with. The allowance forgives late cancellations: the family is not charged and can take a make-up, and the academy pays the tutor a share for the time kept free. The tutor earns the rest if the make-up is taught. A tutor’s own approved terms replace the allowance for their new classes."
                >
                  <Field
                    label="Free cancellation until"
                    name="cancellationCutoffHours"
                    type="number"
                    min="0"
                    suffix="hours before"
                    defaultValue={seed?.cancellationCutoffHours ?? 24}
                  />
                  <Check
                    label="Charge late cancellations"
                    name="lateCancellationBillable"
                    defaultChecked={seed?.lateCancellationBillable ?? true}
                  />
                  <Check
                    label="Charge missed lessons"
                    name="noShowBillable"
                    defaultChecked={seed?.noShowBillable ?? true}
                  />
                  <Field
                    label="Late cancellations forgiven each month (0 for none)"
                    name="lateCancelAllowancePerMonth"
                    type="number"
                    min="0"
                    suffix="per class"
                    defaultValue={seed?.lateCancelAllowancePerMonth ?? 0}
                  />
                  <Field
                    label="Make-up within"
                    name="lateCancelMakeUpDays"
                    type="number"
                    min="1"
                    suffix="days"
                    defaultValue={seed?.lateCancelMakeUpDays ?? 14}
                  />
                  <Field
                    label="Tutor’s share of a forgiven lesson"
                    name="lateCancelTutorSharePercent"
                    type="number"
                    min="0"
                    suffix="%"
                    defaultValue={(seed?.lateCancelTutorShareBps ?? 5000) / 100}
                  />
                  <Field
                    label="Notice to move a lesson or take a make-up"
                    name="familyMoveNoticeHours"
                    type="number"
                    min="0"
                    suffix="hours"
                    defaultValue={seed?.familyMoveNoticeHours ?? 24}
                  />
                </Group>
                {trialsRetired ? null : (
                  <Group legend="Trial lesson">
                    <Check
                      label="Offer a trial lesson"
                      name="trialEnabled"
                      defaultChecked={seed?.trialEnabled ?? false}
                    />
                    <Field
                      label="Trial price (empty for free)"
                      name="trialPrice"
                      type="number"
                      step="0.01"
                      min="0"
                      suffix={currency}
                      defaultValue={
                        seed?.trialPriceMinor
                          ? fromMinor(seed.trialPriceMinor)
                          : undefined
                      }
                    />
                  </Group>
                )}
                <Group legend="Introductory offer">
                  <Select
                    label="Weekly class offer"
                    name="introductoryOffer"
                    defaultValue={seed?.introductoryOffer ?? 'none'}
                    options={[
                      { value: 'none', label: 'No introductory offer' },
                      {
                        value: 'first_recurring_lesson_free',
                        label: 'First lesson free',
                      },
                      {
                        value: 'first_week_free',
                        label: 'First week free (up to 2 lessons)',
                      },
                    ]}
                  />
                  <p className="text-sm text-muted-foreground">
                    Lesson 1 of the real weekly class, on prepaid or pay-after. Once per
                    learner and subject; the academy funds the tutor’s normal pay.
                    {trialsRetired
                      ? ''
                      : ' It replaces trials, so turn trials off to offer it.'}
                  </p>
                </Group>
              </>
            );
          }}
        </Section>
      )}

      {section === 'rates' && (
        <Section<PricingDefaultRowVM>
          title="Rates and margins"
          description="Subject default tutor rates, and the academy margin for the organization or one subject. Families pay tutor rate + margin − discounts, then tax."
          addLabel="New rate or margin"
          changeTitle="Change rate or margin"
          submitLabel="Publish rate or margin"
          today={data.today}
          rows={data.pricingDefaults}
          rowName={(row) =>
            `${PRICING_KIND_LABELS[row.kind]}${row.subjectId ? ` for ${subjectName(row.subjectId)}` : ''}`
          }
          empty="No subject rates or margins yet."
          columns={[
            {
              header: 'Setting',
              cell: (row) => (
                <span className="font-medium">{PRICING_KIND_LABELS[row.kind]}</span>
              ),
            },
            {
              header: 'Subject',
              cell: (row) => subjectName(row.subjectId) ?? muted('Every subject'),
            },
            { header: 'Amount', cell: (row) => adjustment(row.marginUnit, row.amount) },
          ]}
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
          {(seed) => (
            <>
              <Select
                label="Setting"
                name="kind"
                defaultValue={seed?.kind ?? 'subject_rate'}
                options={Object.entries(PRICING_KIND_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              <Select
                label="Subject"
                name="subjectId"
                defaultValue={seed?.subjectId ?? undefined}
                options={subjectOptions}
              />
              <Select
                label="Margin unit"
                name="unit"
                defaultValue={seed?.marginUnit ?? 'fixed'}
                options={[
                  { value: 'fixed', label: `Fixed (${currency})` },
                  { value: 'percentage', label: 'Percentage of tutor pay' },
                ]}
              />
              <Field
                label="Amount"
                name="amount"
                type="number"
                step="0.01"
                required
                defaultValue={
                  seed ? amountInput(seed.marginUnit, seed.amount) : undefined
                }
              />
            </>
          )}
        </Section>
      )}

      {section === 'discounts' && (
        <Section<DiscountRowVM>
          title="Discounts"
          description="Come out of the academy margin and never reduce tutor pay. Apply to existing classrooms from the effective date. Enter 0 to end a discount."
          addLabel="New discount"
          changeTitle="Change discount"
          submitLabel="Publish discount"
          today={data.today}
          rows={data.discounts}
          rowName={(row) => `${row.label ?? 'Discount'} for ${discountTarget(row)}`}
          empty="No discounts."
          columns={[
            {
              header: 'Discount',
              cell: (row) => (
                <span className="font-medium">{row.label ?? 'Discount'}</span>
              ),
            },
            { header: 'Applies to', cell: discountTarget },
            {
              header: 'Amount',
              cell: (row) =>
                row.amount === 0 ? muted('Ended') : adjustment(row.unit, row.amount),
            },
          ]}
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
          {(seed) => (
            <>
              <DiscountTarget
                families={data.families.map((family) => ({
                  value: family.id,
                  label: family.name,
                }))}
                subjects={subjectOptions}
                classrooms={lookupOptions.classrooms(lookups)}
                initialScope={seed?.scope}
                initialId={seed?.scopeId ?? undefined}
              />
              <Select
                label="Discount type"
                name="unit"
                defaultValue={seed?.unit ?? 'percentage'}
                options={[
                  { value: 'percentage', label: 'Percentage of the lesson price' },
                  { value: 'fixed', label: `Fixed per lesson (${currency})` },
                ]}
              />
              <Field
                label="Amount"
                name="amount"
                type="number"
                step="0.01"
                required
                defaultValue={seed ? amountInput(seed.unit, seed.amount) : undefined}
              />
              <Field
                label="Shown to families as"
                name="label"
                placeholder="Sibling discount"
                defaultValue={seed?.label ?? undefined}
              />
            </>
          )}
        </Section>
      )}

      {section === 'tax' && (
        <Section<TaxRateRowVM>
          title="Tax"
          description="Worked out per lesson and rounded to the nearest cent. Inclusive prices already contain the tax; otherwise tax is added on top. A 0% rate means no tax."
          addLabel="New tax rate"
          changeTitle="Change tax rate"
          submitLabel="Publish tax rate"
          today={data.today}
          rows={data.taxRates}
          rowName={(row) => `${row.label} from ${row.effectiveFrom}`}
          empty="No tax."
          columns={[
            {
              header: 'Tax',
              cell: (row) => (
                <span className="font-medium">
                  {row.basisPoints === 0 ? 'No tax' : row.label}
                </span>
              ),
            },
            { header: 'Rate', cell: (row) => percentLabel(row.basisPoints) },
            {
              header: 'Prices',
              cell: (row) =>
                row.basisPoints === 0
                  ? muted('—')
                  : row.inclusive
                    ? 'Include tax'
                    : 'Tax added on top',
            },
            {
              header: 'Set by',
              cell: (row) => (row.source === 'stripe' ? 'Stripe Tax' : 'Staff'),
            },
          ]}
          extraAction={
            stripeTax
              ? {
                  label: 'Use Stripe Tax',
                  title: 'Use Stripe Tax',
                  description:
                    'Stripe Tax works out the rate from the registrations, head office and default tax code in your Stripe Dashboard. It is checked once and published as your tax rate from the date you choose, and again whenever you do this. Families are taxed at your head office’s rate.',
                  submitLabel: 'Get rate from Stripe',
                  fields: <Check label="Prices include tax" name="inclusive" />,
                  onSubmit: async (fields) => {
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
                  },
                }
              : undefined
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
          {(seed) => (
            <>
              <Field
                label="Tax name"
                name="label"
                defaultValue={seed?.label ?? 'Tax'}
                required
              />
              <Field
                label="Rate (%)"
                name="rate"
                type="number"
                step="0.01"
                required
                defaultValue={seed ? String(seed.basisPoints / 100) : undefined}
              />
              <Check
                label="Prices include tax"
                name="inclusive"
                defaultChecked={seed?.inclusive ?? false}
              />
            </>
          )}
        </Section>
      )}

      {section === 'receipts' && (
        <Section<ReceiptIdentityRowVM>
          title="Receipts and branding"
          description="The legal name, address, tax ID, support contact and logo on top-ups, bills and receipts. Issued documents keep the details of their issue date."
          addLabel="Add receipt version"
          changeTitle="Edit receipt details"
          submitLabel="Publish receipt details"
          today={data.today}
          rows={data.receiptIdentities}
          newSeed={data.receiptIdentities.find((row) => row.current) ?? null}
          rowName={(row) => `receipt details from ${row.effectiveFrom}`}
          empty="No receipt details have been published. Add a version to review and publish the defaults from Organization Settings."
          columns={[
            {
              header: 'Legal name',
              cell: (row) => <span className="font-medium">{row.legalName}</span>,
            },
            { header: 'Support email', cell: (row) => row.supportEmail },
            { header: 'Tax ID', cell: (row) => row.taxId ?? muted('None') },
          ]}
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
          {(seed) => (
            <>
              <Field
                label="Legal name"
                name="legalName"
                required
                defaultValue={seed?.legalName ?? data.receiptDefaults?.legalName}
              />
              <Field
                label="Address"
                name="address"
                required
                defaultValue={seed?.address ?? data.receiptDefaults?.address ?? undefined}
              />
              <Field
                label="Tax ID"
                name="taxId"
                defaultValue={seed?.taxId ?? undefined}
              />
              <Field
                label="Support email"
                name="supportEmail"
                type="email"
                required
                defaultValue={
                  seed?.supportEmail ?? data.receiptDefaults?.supportEmail ?? undefined
                }
              />
              <Field
                label="Logo URL (https)"
                name="logoUrl"
                type="url"
                defaultValue={seed?.logoUrl ?? undefined}
              />
            </>
          )}
        </Section>
      )}
    </div>
  );
}
