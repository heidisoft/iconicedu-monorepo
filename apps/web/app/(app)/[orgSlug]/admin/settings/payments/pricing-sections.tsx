'use client';

import { useId, useState } from 'react';
import {
  describeFamilyPricingRule,
  FAMILY_PRICING_METHODS,
  familyPricingMethodLabel,
  familyPricingRuleOf,
} from '@iconicedu/shared-types';
import type {
  BillingSettingsOverviewVM,
  FamilyPricingMethod,
  PricingDefaultRowVM,
  RateBoundsRowVM,
} from '@iconicedu/shared-types';
import {
  adjustment,
  amountInput,
  amountOf,
  Check,
  currentOf,
  dated,
  Field,
  fromMinor,
  Section,
  Select,
  text,
  toMinor,
} from './effective-settings';
import {
  AdminField,
  AdminNativeSelect,
} from '@iconicedu/web/components/admin/admin-form';
import type { PublishBillingSetting } from './use-billing-settings';
import { currencyMinorDigits, currencyOptions, minorToMajor } from '@iconicedu/utils';
import {
  formatMinor,
  parseMajorToMinor,
} from '@iconicedu/web/lib/billing/family-billing.api';

type PricingSectionProps = {
  data: BillingSettingsOverviewVM;
  /** The organization's billing currency; prices in any other are left out. */
  currency: string;
  publish: PublishBillingSetting;
  readOnly?: boolean;
};

const inCurrency = (currency: string) => (row: { currency: string }) =>
  row.currency === currency;

const isFamilyPrice = (row: PricingDefaultRowVM) =>
  row.kind === 'subject_family_price' || row.kind === 'organization_family_price';

/** A row's family pricing rule (ADR-035). */
const ruleOf = (row: PricingDefaultRowVM) =>
  familyPricingRuleOf({
    kind: row.kind,
    amount: row.amount,
    marginUnit: row.marginUnit,
    effectiveFrom: row.effectiveFrom,
  });

/** The method a row's form opens on; an ended price opens on the default. */
const methodOf = (row: PricingDefaultRowVM): FamilyPricingMethod => {
  const { method } = ruleOf(row);
  return method === 'none' ? 'plus_percent' : method;
};

/**
 * Of a level's current margin and family price, the one pricing lessons: the
 * newer, with a family price winning a tie (ADR-026). A family price of 0 has
 * ended, so the margin applies.
 */
function inForce(rows: readonly PricingDefaultRowVM[]) {
  const current = rows.filter(
    (row) => row.current && !(isFamilyPrice(row) && row.amount === 0),
  );
  return (
    current.sort(
      (a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom) ||
        Number(isFamilyPrice(b)) - Number(isFamilyPrice(a)),
    )[0] ?? null
  );
}

/**
 * The academy's family pricing rule (`subjectId` null), or one subject's in
 * its place (ADR-035): a fixed rate per hour, the tutor's rate plus a fixed
 * amount a lesson, or the tutor's rate plus a percentage.
 */
export function FamilyPricingSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
  academyCurrency = currency,
}: PricingSectionProps & {
  subjectId: string | null;
  /**
   * ADR-035 phase 3b: the academy currency when `currency` is a family
   * currency. Without a rule of its own there, the academy's rule is converted.
   */
  academyCurrency?: string;
}) {
  const prices = data.pricingDefaults.filter(inCurrency(currency));
  const converted = currency !== academyCurrency;
  const own = subjectId !== null;
  const rows = prices.filter((row) =>
    own
      ? (row.kind === 'subject_margin' || row.kind === 'subject_family_price') &&
        row.subjectId === subjectId
      : row.kind === 'organization_margin' || row.kind === 'organization_family_price',
  );
  const academy = inForce(
    prices.filter(
      (row) =>
        row.kind === 'organization_margin' || row.kind === 'organization_family_price',
    ),
  );
  const money = (minor: number) => `${currency} ${fromMinor(minor)}`;
  const describe = (row: PricingDefaultRowVM) => {
    const rule = ruleOf(row);
    return rule.method === 'none'
      ? 'Ended'
      : describeFamilyPricingRule(rule, currency, money);
  };
  const seed = inForce(rows);
  return (
    <Section<PricingDefaultRowVM>
      title="Family pricing"
      description={
        own
          ? 'How families are charged for this subject: a fixed rate per hour whoever teaches, or the tutor’s rate plus a fixed amount a lesson or a percentage. Families see only the final price, less discounts, then tax. Once a subject has its own rule, changes to the academy’s no longer reach it. A tutor’s own override comes before it.'
          : 'How families are charged for every subject without its own rule: a fixed rate per hour whoever teaches, or the tutor’s rate plus a fixed amount a lesson or a percentage. Families see only the final price, less discounts, then tax. Switching method replaces the rule from its date.'
      }
      addLabel={rows.length || !own ? 'Change rule' : 'Set its own rule'}
      changeTitle="Change family pricing"
      submitLabel="Publish rule"
      today={data.today}
      rows={rows}
      newSeed={seed}
      rowName={(row) => `family pricing from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty={
        converted
          ? `No ${currency} rule ${own ? 'for this subject ' : ''}yet. Families billed in ${currency} pay the ${academyCurrency} rule that applies, converted at each month’s locked rate and rounded up.`
          : !own
            ? 'No family pricing yet. Booking stays closed until you publish a rule.'
            : academy
              ? `Uses the academy rule: ${describe(academy)}.`
              : 'Nothing set for this subject, and nothing for the academy yet.'
      }
      columns={[{ header: 'Families pay', cell: describe }]}
      onSubmit={(fields) => {
        const method = text(fields, 'method') as FamilyPricingMethod;
        return publish('/pricing/family-pricing', {
          ...dated(fields),
          currency,
          subjectId: subjectId ?? undefined,
          method,
          amount: amountOf(fields, method === 'plus_percent' ? 'percentage' : 'fixed'),
        });
      }}
    >
      {(seed) => (
        <>
          <Select
            label="Families pay"
            name="method"
            defaultValue={seed ? methodOf(seed) : 'plus_percent'}
            options={FAMILY_PRICING_METHODS.map((method) => ({
              value: method,
              label: familyPricingMethodLabel(method, currency),
            }))}
          />
          <Field
            label="Amount"
            name="amount"
            type="number"
            min="0"
            step="0.01"
            required
            defaultValue={
              seed
                ? isFamilyPrice(seed)
                  ? fromMinor(seed.amount)
                  : amountInput(seed.marginUnit, seed.amount)
                : undefined
            }
          />
        </>
      )}
    </Section>
  );
}

/**
 * Family pricing for the academy or a subject, in the currency staff pick.
 * While family currencies are on (ADR-035 phase 3b), the academy currency and
 * every enabled family currency can each have their own rule; a rule in a
 * family currency prices that currency's families.
 */
export function FamilyPricingByCurrency(
  props: PricingSectionProps & { subjectId: string | null },
) {
  const { data, currency } = props;
  const id = useId();
  const [selected, setSelected] = useState(currency);
  const currencies = [
    currency,
    ...(data.familyCurrencies?.currencies ?? [])
      .filter((row) => row.enabled && row.currency !== currency)
      .map((row) => row.currency),
  ];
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
          {currency} rule is published at the same level: the newer rule wins, converted.
        </p>
      )}
      <FamilyPricingSection
        key={shown}
        {...props}
        currency={shown}
        academyCurrency={currency}
      />
    </>
  );
}

/**
 * ADR-042 §3: what tutors earn where neither they, their class nor the subject has a
 * rate: one default in each currency tutors are paid in. Never converted.
 */
export function AcademyRateSection({
  data,
  currency,
  publish,
  readOnly,
}: PricingSectionProps) {
  const rows = data.pricingDefaults.filter((row) => row.kind === 'organization_rate');
  return (
    <Section<PricingDefaultRowVM>
      title="Default tutor rates"
      description="What every tutor earns per lesson unless their subject, their class or they themselves have a rate. Set one for each currency you pay tutors in; amounts are never converted between them. Enter 0 to end one."
      addLabel="Set default rate"
      changeTitle="Change default rate"
      submitLabel="Publish rate"
      today={data.today}
      rows={rows}
      rowName={(row) => `${row.currency} default rate from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty="No default rates yet. Each subject or tutor needs its own rate until you set one."
      columns={[
        { header: 'Currency', cell: (row) => row.currency },
        {
          header: 'Tutor earns',
          cell: (row) =>
            row.amount > 0
              ? `${formatMinor(row.amount, row.currency)} per lesson`
              : 'Ended',
        },
      ]}
      onSubmit={(fields) => {
        const code = text(fields, 'currency');
        const amount = parseMajorToMinor(text(fields, 'amount'), code);
        if (amount === null)
          throw new Error(
            `Enter an amount in ${code}, like ${code === 'JPY' ? '4500' : '45.00'}.`,
          );
        return publish('/pricing/defaults', {
          ...dated(fields),
          currency: code,
          kind: 'organization_rate',
          amount,
        });
      }}
    >
      {(seed) => (
        <>
          <Select
            label="Currency"
            name="currency"
            defaultValue={seed?.currency ?? currency}
            options={currencyOptions()}
          />
          <Field
            label="Tutor earns per lesson"
            name="amount"
            required
            defaultValue={
              seed
                ? minorToMajor(seed.amount, seed.currency).toFixed(
                    currencyMinorDigits(seed.currency),
                  )
                : undefined
            }
          />
        </>
      )}
    </Section>
  );
}

/** What tutors of a subject earn unless they have an approved rate of their own. */
export function DefaultRateSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
}: PricingSectionProps & { subjectId: string }) {
  const rates = data.pricingDefaults.filter(inCurrency(currency));
  const rows = rates.filter(
    (row) => row.kind === 'subject_rate' && row.subjectId === subjectId,
  );
  const academy = currentOf(rates.filter((row) => row.kind === 'organization_rate'));
  return (
    <Section<PricingDefaultRowVM>
      title="Default tutor rate"
      description="What tutors earn for this subject unless they have their own approved rate. Without it, the academy’s default rate applies."
      addLabel={rows.length ? 'Change rate' : 'Set rate'}
      changeTitle="Change rate"
      submitLabel="Publish rate"
      today={data.today}
      rows={rows}
      newSeed={currentOf(rows)}
      rowName={(row) => `default rate from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty={
        academy?.amount
          ? `Uses the academy default: ${adjustment(currency, 'fixed', academy.amount)}.`
          : 'No default rate yet, and none for the academy. Booking needs one of them.'
      }
      columns={[
        { header: 'Rate', cell: (row) => adjustment(currency, 'fixed', row.amount) },
      ]}
      onSubmit={(fields) =>
        publish('/pricing/defaults', {
          ...dated(fields),
          currency,
          kind: 'subject_rate',
          subjectId,
          amount: amountOf(fields, 'fixed'),
        })
      }
    >
      {(seed) => (
        <Field
          label="Rate"
          name="amount"
          type="number"
          min="0"
          step="0.01"
          suffix={currency}
          required
          defaultValue={seed ? fromMinor(seed.amount) : undefined}
        />
      )}
    </Section>
  );
}

/** The limits tutors' own rates must fall within, and whether they may propose one. */
export function RateRangeSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
}: PricingSectionProps & { subjectId: string }) {
  const bounds = data.rateBounds.filter(inCurrency(currency));
  const rows = bounds.filter((row) => row.subjectId === subjectId);
  // Set before limits were per subject; still applies where a subject has none.
  const academy = currentOf(bounds.filter((row) => !row.subjectId));
  const range = (row: RateBoundsRowVM) =>
    `${currency} ${fromMinor(row.minimum)} to ${fromMinor(row.maximum)}`;
  return (
    <Section<RateBoundsRowVM>
      title="Tutor rate range"
      description="The lowest and highest rate a tutor can have for this subject, and whether they can propose their own."
      addLabel={rows.length ? 'Change range' : 'Set range'}
      changeTitle="Change range"
      submitLabel="Publish range"
      today={data.today}
      rows={rows}
      newSeed={currentOf(rows)}
      rowName={(row) => `rate range from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty={
        academy
          ? `Uses the academy range: ${range(academy)}.`
          : 'No range yet. Tutors can’t propose their own rate until you set one.'
      }
      columns={[
        { header: 'Range', cell: range },
        {
          header: 'Tutor proposals',
          cell: (row) =>
            !row.allowTutorSubmission
              ? 'Not allowed'
              : row.requireStaffApproval
                ? 'Allowed, staff approve'
                : 'Allowed, no approval needed',
        },
      ]}
      onSubmit={(fields) =>
        publish('/pricing/rate-bounds', {
          ...dated(fields),
          subjectId,
          currency,
          minimum: toMinor(text(fields, 'minimum')),
          maximum: toMinor(text(fields, 'maximum')),
          allowTutorSubmission: text(fields, 'allowTutorSubmission') === 'true',
          requireStaffApproval: text(fields, 'requireStaffApproval') === 'true',
        })
      }
    >
      {(seed) => (
        <>
          <Field
            label="Minimum"
            name="minimum"
            type="number"
            min="0"
            step="0.01"
            suffix={currency}
            required
            defaultValue={seed ? fromMinor(seed.minimum) : undefined}
          />
          <Field
            label="Maximum"
            name="maximum"
            type="number"
            min="0"
            step="0.01"
            suffix={currency}
            required
            defaultValue={seed ? fromMinor(seed.maximum) : undefined}
          />
          <Check
            label="Tutors can propose their own rate"
            name="allowTutorSubmission"
            defaultChecked={seed?.allowTutorSubmission ?? false}
          />
          <Check
            label="Staff approval required"
            name="requireStaffApproval"
            defaultChecked={seed?.requireStaffApproval ?? true}
          />
        </>
      )}
    </Section>
  );
}
