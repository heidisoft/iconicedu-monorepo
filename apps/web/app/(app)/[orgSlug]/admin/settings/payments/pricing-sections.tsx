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

/** The academy's own margin (`subjectId` null), or one subject's in its place. */
export function MarginSection({
  data,
  currency,
  subjectId,
  publish,
  readOnly,
}: PricingSectionProps & { subjectId: string | null }) {
  const margins = data.pricingDefaults.filter(inCurrency(currency));
  const own = subjectId !== null;
  const rows = margins.filter((row) =>
    own
      ? row.kind === 'subject_margin' && row.subjectId === subjectId
      : row.kind === 'organization_margin',
  );
  const academy = currentOf(margins.filter((row) => row.kind === 'organization_margin'));
  const amount = (row: PricingDefaultRowVM) =>
    adjustment(currency, row.marginUnit, row.amount);
  return (
    <Section<PricingDefaultRowVM>
      title={own ? 'Family price' : 'Academy margin'}
      description={
        own
          ? 'The margin added to tutor pay for this subject. Families pay tutor rate + margin − discounts, then tax. Once a subject has its own margin, changes to the academy margin no longer reach it.'
          : 'Added to tutor pay for every subject without its own margin. Families pay tutor rate + margin − discounts, then tax.'
      }
      addLabel={rows.length || !own ? 'Change margin' : 'Set its own margin'}
      changeTitle="Change margin"
      submitLabel="Publish margin"
      today={data.today}
      rows={rows}
      newSeed={currentOf(rows)}
      rowName={(row) => `margin from ${row.effectiveFrom}`}
      readOnly={readOnly}
      empty={
        !own
          ? 'No academy margin yet. Booking stays closed until you publish one.'
          : academy
            ? `Uses the academy margin: ${amount(academy)}.`
            : 'No margin for this subject, and no academy margin yet.'
      }
      columns={[{ header: 'Margin', cell: amount }]}
      onSubmit={(fields) => {
        const unit = text(fields, 'unit');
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
            min="0"
            step="0.01"
            required
            defaultValue={seed ? amountInput(seed.marginUnit, seed.amount) : undefined}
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
