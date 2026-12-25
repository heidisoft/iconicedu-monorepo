'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  MAX_CARD_FEE_RATE_BASIS_POINTS,
  type CardFeeSettingRowVM,
  type PublishCardFeeSettingPayload,
} from '@iconicedu/shared-types';
import type {
  BillingSettingsOverviewVM,
  BillingSettingsRowVM,
  DiscountRowVM,
  DiscountScopeVM,
  ReceiptIdentityRowVM,
  StripeTaxSyncPayload,
  StripeTaxSyncResultVM,
  TaxRateRowVM,
} from '@iconicedu/shared-types';
import { currencyOptionsWith } from '@iconicedu/utils';
import { useAdminMenuOptions } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import {
  billingLookupsSource,
  LookupSelect,
  lookupName,
  lookupOptions,
  useBillingLookups,
  type LookupOption,
} from '@iconicedu/web/components/admin/lookup-select';
import { timezoneOptionsWith } from '@iconicedu/web/components/admin/option-lists';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { AutomaticOffersSection } from './automatic-offers-section';
import { ClassOfferingSection } from './class-offering-section';
import {
  adjustment,
  amountInput,
  amountOf,
  Check,
  dated,
  Field,
  Group,
  muted,
  optionalInt,
  optionalMajor,
  optionalMinor,
  percentLabel,
  Section,
  Select,
  text,
  toBasisPoints,
  toMinor,
} from './effective-settings';
import { ManualFxRatesCard } from './manual-fx-rates-card';
import { PayFxRatesCard } from './pay-fx-rates-card';
import type { BillingSection } from './payment-settings-sections';
import { FamilyCurrenciesSection } from './family-currencies-section';
import { FamilyPricingSection } from './pricing-sections';
import { useBillingSettings, type PublishBillingSetting } from './use-billing-settings';

/**
 * Staff billing settings (TASK-027): tenant billing rules, the all-subjects class
 * offering, family pricing, discounts, tax and receipt identity. What belongs to
 * one subject is edited on that subject's page. Every change is a new effective-dated
 * version with a reason; the API checks the billing permission and records an audit entry.
 */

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

/** Points to each subject whose own setting replaces the one above, and where to change it. */
function SubjectsWithTheirOwn({
  what,
  subjects,
  rows,
}: {
  what: string;
  subjects: Array<{ id: string; name: string }>;
  rows: Array<{ subjectId: string | null }>;
}) {
  const menu = useAdminMenuOptions();
  const list = `${menu?.basePath ?? ''}/admin/settings/subjects`;
  const canOpen = adminPermissionCheck(menu?.permissions)('settings.subjects');
  const own = subjects.filter(({ id }) => rows.some((row) => row.subjectId === id));
  return (
    <p className="text-sm text-muted-foreground">
      {own.length
        ? `Subjects with their own ${what}: `
        : `No subject has its own ${what}. `}
      {own.map(({ id, name }, index) => (
        <React.Fragment key={id}>
          {index > 0 && ', '}
          {canOpen ? (
            <Link className="text-primary hover:underline" href={`${list}/${id}`}>
              {name}
            </Link>
          ) : (
            name
          )}
        </React.Fragment>
      ))}
      {own.length ? '. ' : ''}
      Set one on the subject’s page in Settings → Subjects.
    </p>
  );
}

/** "2.9% + USD 0.30", "2.9%" or "USD 0.30". */
function cardFeeLabel(rateBasisPoints: number, fixedMinor: number, currency: string) {
  const parts = [
    rateBasisPoints > 0 ? percentLabel(rateBasisPoints) : null,
    fixedMinor > 0 ? `${currency} ${(fixedMinor / 100).toFixed(2)}` : null,
  ].filter(Boolean);
  return parts.join(' + ');
}

export function BillingSettingsEditor({
  orgId,
  section,
  stripeTax = false,
}: {
  orgId: string;
  section: BillingSection;
  /** ADR-009: offer taking the tax rate from Stripe Tax. */
  stripeTax?: boolean;
}) {
  const { load, publish, refresh } = useBillingSettings(orgId);
  const lookups = useBillingLookups(billingLookupsSource(orgId));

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
  const currentSettings = data.settings.find((row) => row.current) ?? data.settings[0];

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
      {section === 'billing' && <PayFxRatesCard orgId={orgId} />}

      {section === 'offerings' && (
        <>
          <ClassOfferingSection data={data} subjectId={null} publish={publish} />
          <SubjectsWithTheirOwn
            what="class offering"
            subjects={data.subjects}
            rows={data.offerings}
          />
        </>
      )}

      {section === 'rates' && (
        <>
          <AcademyFamilyPricing data={data} currency={currency} publish={publish} />
          <SubjectsWithTheirOwn
            what="family pricing rule"
            subjects={data.subjects}
            rows={data.pricingDefaults.filter(
              (row) =>
                row.kind === 'subject_margin' || row.kind === 'subject_family_price',
            )}
          />
        </>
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
                row.amount === 0
                  ? muted('Ended')
                  : adjustment(currency, row.unit, row.amount),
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
                subjects={data.subjects.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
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

      {section === 'discounts' && (
        <AutomaticOffersSection data={data} publish={publish} />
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
                      `/billing/${encodeURIComponent(orgId)}/pricing/tax/stripe-sync`,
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

      {section === 'card-fees' && (
        <Section<CardFeeSettingRowVM>
          title="Card fees"
          description={`Passes your card processing cost on to families: a percentage of each card payment plus a fixed amount, taxed at your tax rate. Families see it before they pay, on its own line, and it never becomes credit. A refund of a whole payment returns it unless staff choose to keep it. Check that card surcharges are allowed where you and your families are before you switch this on. The rate can be at most ${MAX_CARD_FEE_RATE_BASIS_POINTS / 100}%.`}
          addLabel="New card fee"
          changeTitle="Change card fee"
          submitLabel="Publish card fee"
          today={data.today}
          rows={(data.cardFees ?? []).filter((row) => row.currency === currency)}
          rowName={(row) => `Card fee from ${row.effectiveFrom}`}
          empty="No card fee. Families pay what they owe and nothing more."
          columns={[
            {
              header: 'Card fee',
              cell: (row) =>
                row.enabled ? (
                  <span className="font-medium">
                    {cardFeeLabel(row.rateBasisPoints, row.fixedMinor, currency)}
                  </span>
                ) : (
                  muted('Off')
                ),
            },
          ]}
          onSubmit={(fields) => {
            const body: PublishCardFeeSettingPayload = {
              ...dated(fields),
              currency,
              enabled: text(fields, 'enabled') === 'true',
              rateBasisPoints: toBasisPoints(text(fields, 'rate') || '0'),
              fixedMinor: toMinor(text(fields, 'fixed') || '0'),
            };
            return publish('/pricing/card-fee', { ...body });
          }}
        >
          {(seed) => (
            <>
              <Check
                label="Charge families a card fee"
                name="enabled"
                defaultChecked={seed?.enabled ?? true}
              />
              <Field
                label="Rate (%)"
                name="rate"
                type="number"
                step="0.01"
                min="0"
                defaultValue={seed ? String(seed.rateBasisPoints / 100) : undefined}
              />
              <Field
                label={`Fixed amount per payment (${currency})`}
                name="fixed"
                type="number"
                step="0.01"
                min="0"
                defaultValue={seed ? (seed.fixedMinor / 100).toFixed(2) : undefined}
              />
            </>
          )}
        </Section>
      )}

      {section === 'currencies' &&
        (data.familyCurrencies ? (
          <FamilyCurrenciesSection data={data.familyCurrencies} publish={publish} />
        ) : (
          <p role="status" className="text-muted-foreground text-sm">
            Family currencies are not available for this organization.
          </p>
        ))}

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

/**
 * The academy's family pricing rule. While family currencies are on (ADR-035
 * phase 3b), staff pick the academy currency or an enabled family currency;
 * a rule in a family currency wins over the converted academy rule.
 */
function AcademyFamilyPricing({
  data,
  currency,
  publish,
}: {
  data: BillingSettingsOverviewVM;
  currency: string;
  publish: PublishBillingSetting;
}) {
  const id = React.useId();
  const [selected, setSelected] = React.useState(currency);
  const currencies = data.familyCurrencies
    ? [
        currency,
        ...data.familyCurrencies.currencies
          .filter((row) => row.enabled && row.currency !== currency)
          .map((row) => row.currency),
      ]
    : [currency];
  const shown = currencies.includes(selected) ? selected : currency;
  return (
    <>
      {currencies.length > 1 && (
        <AdminField id={`${id}-currency`} label="Pricing currency">
          <AdminNativeSelect
            id={`${id}-currency`}
            value={shown}
            onChange={(event) => setSelected(event.target.value)}
          >
            {currencies.map((code) => (
              <option key={code} value={code}>
                {code === currency ? `${code} (academy currency)` : code}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
      )}
      {shown !== currency && (
        <p className="text-sm text-muted-foreground">
          A {shown} rule prices lessons for families billed in {shown} until a newer{' '}
          {currency} rule is published: the newer rule wins, converted.
        </p>
      )}
      <FamilyPricingSection
        key={shown}
        data={data}
        currency={shown}
        academyCurrency={currency}
        subjectId={null}
        publish={publish}
      />
    </>
  );
}
