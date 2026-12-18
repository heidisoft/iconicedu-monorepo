'use client';

import type {
  BillingSettingsOverviewVM,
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
import type { PublishBillingSetting } from './use-billing-settings';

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
 * The academy's own pricing (`subjectId` null), or one subject's in its place:
 * a margin added to tutor pay, or a fixed family price per hour where the
 * margin is what is left after tutor pay (ADR-026).
 */
export function MarginSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
}: PricingSectionProps & { subjectId: string | null }) {
  const prices = data.pricingDefaults.filter(inCurrency(currency));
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
  const amount = (row: PricingDefaultRowVM) =>
    isFamilyPrice(row)
      ? row.amount === 0
        ? 'Family price ended'
        : `Families pay ${currency} ${fromMinor(row.amount)} an hour`
      : adjustment(currency, row.marginUnit, row.amount);
  const seed = inForce(rows);
  return (
    <Section<PricingDefaultRowVM>
      title={own ? 'Family price' : 'Academy margin'}
      description={
        own
          ? 'What families pay for this subject: a margin added to tutor pay, or a fixed price per hour where the academy keeps what is left after tutor pay. Families pay that, less discounts, then tax. Once a subject has its own, changes to the academy’s no longer reach it. A tutor’s own family price comes before it.'
          : 'What families pay for every subject without its own: a margin added to tutor pay, or a fixed price per hour where the academy keeps what is left after tutor pay. Families pay that, less discounts, then tax. Of a margin and a family price, the newer applies.'
      }
      addLabel={rows.length || !own ? 'Change margin' : 'Set its own margin'}
      changeTitle="Change margin"
      submitLabel="Publish margin"
      today={data.today}
      rows={rows}
      newSeed={seed}
      rowName={(row) =>
        `${isFamilyPrice(row) ? 'family price' : 'margin'} from ${row.effectiveFrom}`
      }
      readOnly={readOnly}
      empty={
        !own
          ? 'No academy margin or family price yet. Booking stays closed until you publish one.'
          : academy
            ? `Uses the academy margin: ${amount(academy)}.`
            : 'Nothing set for this subject, and nothing for the academy yet.'
      }
      columns={[{ header: 'Pricing', cell: amount }]}
      onSubmit={(fields) => {
        const unit = text(fields, 'unit');
        if (unit === 'family_price')
          return publish('/pricing/defaults', {
            ...dated(fields),
            currency,
            kind: own ? 'subject_family_price' : 'organization_family_price',
            subjectId: subjectId ?? undefined,
            amount: toMinor(text(fields, 'amount')),
          });
        return publish('/pricing/defaults', {
          ...dated(fields),
          currency,
          kind: own ? 'subject_margin' : 'organization_margin',
          subjectId: subjectId ?? undefined,
          marginUnit: unit,
          amount: amountOf(fields, unit),
        });
      }}
    >
      {(seed) => (
        <>
          <Select
            label="How families are priced"
            name="unit"
            defaultValue={
              seed
                ? isFamilyPrice(seed)
                  ? 'family_price'
                  : (seed.marginUnit ?? 'fixed')
                : 'fixed'
            }
            options={[
              { value: 'fixed', label: `Margin: fixed amount (${currency})` },
              { value: 'percentage', label: 'Margin: percentage of tutor pay' },
              { value: 'family_price', label: `Family price per hour (${currency})` },
            ]}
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

/** What tutors of a subject earn unless they have an approved rate of their own. */
export function DefaultRateSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
}: PricingSectionProps & { subjectId: string }) {
  const rows = data.pricingDefaults
    .filter(inCurrency(currency))
    .filter((row) => row.kind === 'subject_rate' && row.subjectId === subjectId);
  return (
    <Section<PricingDefaultRowVM>
      title="Default tutor rate"
      description="What tutors earn for this subject unless they have their own approved rate. Booking needs it even when every tutor has one."
      addLabel={rows.length ? 'Change rate' : 'Set rate'}
      changeTitle="Change rate"
      submitLabel="Publish rate"
      today={data.today}
      rows={rows}
      newSeed={currentOf(rows)}
      rowName={(row) => `default rate from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty="No default rate yet."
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
