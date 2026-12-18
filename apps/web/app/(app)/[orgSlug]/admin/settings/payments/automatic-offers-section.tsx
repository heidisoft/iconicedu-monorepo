'use client';

import * as React from 'react';
import type {
  AutomaticOfferRowVM,
  AutomaticOfferScope,
  BillingSettingsOverviewVM,
  OfferCombinationRowVM,
} from '@iconicedu/shared-types';
import { Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminNativeCheckbox,
  AdminNativeSelect,
  AdminToggleField,
} from '@iconicedu/web/components/admin/admin-form';
import { LookupSelect } from '@iconicedu/web/components/admin/lookup-select';
import {
  currentOf,
  dated,
  Field,
  muted,
  percentLabel,
  Section,
  Select,
  text,
  toBasisPoints,
} from './effective-settings';
import type { PublishBillingSetting } from './use-billing-settings';

const OFFER_TYPES = {
  family: {
    name: 'Family offer',
    count: 'children in classes',
    label: 'Family discount',
    explain:
      'Every child’s lessons get the saving once the family has this many children in weekly classes.',
  },
  weekly_plan: {
    name: 'Weekly plan',
    count: 'weekly classes per child',
    label: 'Weekly plan saving',
    explain:
      'Each of a child’s classes gets the saving once the child has this many weekly classes, in any subject.',
  },
} as const;

const SCOPE_LABELS: Record<AutomaticOfferScope, string> = {
  organization: 'Everyone',
  subject: 'One subject',
  tutor: 'One tutor',
  tutor_subject: 'One tutor in one subject',
  classroom: 'One classroom',
};

type Names = Pick<BillingSettingsOverviewVM, 'subjects'> & {
  tutors: Array<{ id: string; name: string }>;
  classrooms: Array<{ id: string; name: string }>;
};

function nameOf(list: Array<{ id: string; name: string }>, id: string | null) {
  return list.find((item) => item.id === id)?.name ?? 'Removed';
}

export function offerTarget(row: AutomaticOfferRowVM, names: Names) {
  switch (row.scope) {
    case 'organization':
      return 'Everyone';
    case 'subject':
      return nameOf(names.subjects, row.subjectId);
    case 'tutor':
      return nameOf(names.tutors, row.tutorProfileId);
    case 'tutor_subject':
      return `${nameOf(names.tutors, row.tutorProfileId)} · ${nameOf(names.subjects, row.subjectId)}`;
    case 'classroom':
      return nameOf(names.classrooms, row.classroomId);
  }
}

/**
 * The share of the family price that is academy margin, per subject, in basis
 * points: an offer above it loses money on that subject's lessons (ADR-023).
 * Uses the academy-wide defaults; a tutor's own rate can change it.
 */
export function marginShares(data: BillingSettingsOverviewVM) {
  const current = data.pricingDefaults.filter(
    (row) => row.current && (!data.currency || row.currency === data.currency),
  );
  const academy = current.find((row) => row.kind === 'organization_margin');
  return data.subjects.flatMap((subject) => {
    const margin =
      current.find(
        (row) => row.kind === 'subject_margin' && row.subjectId === subject.id,
      ) ?? academy;
    if (!margin) return [];
    let share: number;
    if (margin.marginUnit === 'percentage') {
      share = (margin.amount * 10_000) / (10_000 + margin.amount);
    } else {
      const rate = current.find(
        (row) => row.kind === 'subject_rate' && row.subjectId === subject.id,
      );
      if (!rate || rate.amount + margin.amount === 0) return [];
      share = (margin.amount * 10_000) / (rate.amount + margin.amount);
    }
    return [{ subjectId: subject.id, name: subject.name, shareBps: Math.floor(share) }];
  });
}

function OfferFields({
  seed,
  names,
  shares,
}: {
  seed: AutomaticOfferRowVM | null;
  names: Names;
  shares: ReturnType<typeof marginShares>;
}) {
  const id = React.useId();
  const [offerType, setOfferType] = React.useState<keyof typeof OFFER_TYPES>(
    seed?.offerType ?? 'weekly_plan',
  );
  const [scope, setScope] = React.useState<AutomaticOfferScope>(
    seed?.scope ?? 'organization',
  );
  const [subjectId, setSubjectId] = React.useState(seed?.subjectId ?? '');
  const [percent, setPercent] = React.useState(String((seed?.basisPoints ?? 1000) / 100));
  const [enabled, setEnabled] = React.useState(seed?.enabled ?? true);
  const type = OFFER_TYPES[offerType];
  const sameScope = seed?.scope === scope;
  const basisPoints = toBasisPoints(percent);
  const affected =
    scope === 'subject' || scope === 'tutor_subject'
      ? shares.filter((share) => share.subjectId === subjectId)
      : shares;
  const overMargin = enabled
    ? affected.filter((share) => basisPoints > share.shareBps)
    : [];
  const subjects = names.subjects.map(({ id: value, name }) => ({ value, label: name }));
  return (
    <>
      <AdminField id={`${id}-type`} label="Offer">
        <AdminNativeSelect
          id={`${id}-type`}
          name="offerType"
          value={offerType}
          onChange={(event) =>
            setOfferType(event.target.value as keyof typeof OFFER_TYPES)
          }
        >
          <option value="weekly_plan">Weekly plan: more weekly classes per child</option>
          <option value="family">Family: more children in classes</option>
        </AdminNativeSelect>
      </AdminField>
      <AdminField id={`${id}-scope`} label="Applies to">
        <AdminNativeSelect
          id={`${id}-scope`}
          name="scope"
          value={scope}
          onChange={(event) => setScope(event.target.value as AutomaticOfferScope)}
        >
          {Object.entries(SCOPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </AdminNativeSelect>
      </AdminField>
      {(scope === 'tutor' || scope === 'tutor_subject') && (
        <LookupSelect
          id={`${id}-tutor`}
          name="tutorProfileId"
          label="Tutor"
          required
          defaultValue={sameScope ? (seed?.tutorProfileId ?? undefined) : undefined}
          options={names.tutors.map(({ id: value, name }) => ({ value, label: name }))}
        />
      )}
      {(scope === 'subject' || scope === 'tutor_subject') && (
        <AdminField id={`${id}-subject`} label="Subject" required>
          <AdminNativeSelect
            id={`${id}-subject`}
            name="subjectId"
            required
            value={subjectId}
            onChange={(event) => setSubjectId(event.target.value)}
          >
            <option value="">Choose a subject</option>
            {subjects.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </AdminNativeSelect>
        </AdminField>
      )}
      {scope === 'classroom' && (
        <LookupSelect
          id={`${id}-classroom`}
          name="classroomId"
          label="Classroom"
          required
          defaultValue={sameScope ? (seed?.classroomId ?? undefined) : undefined}
          options={names.classrooms.map(({ id: value, name }) => ({
            value,
            label: name,
          }))}
        />
      )}
      <Field
        key={`${offerType}-count`}
        label={`Qualifies at (${type.count})`}
        name="minCount"
        type="number"
        min="2"
        required
        defaultValue={seed?.offerType === offerType ? seed.minCount : 2}
      />
      <AdminField id={`${id}-percent`} label="Saving" required>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-percent`}
            name="percent"
            type="number"
            min="0.01"
            max="100"
            step="0.01"
            required
            value={percent}
            onChange={(event) => setPercent(event.target.value)}
            className="min-w-0 flex-1"
          />
          <span className="text-muted-foreground shrink-0 text-sm">%</span>
        </div>
      </AdminField>
      <Field
        key={`${offerType}-label`}
        label="Shown to families as"
        name="label"
        required
        defaultValue={seed?.offerType === offerType ? seed.label : type.label}
      />
      <div className="flex flex-col gap-2 sm:col-span-2">
        <AdminToggleField id={`${id}-enabled`} label="Offer is on">
          <AdminNativeCheckbox
            id={`${id}-enabled`}
            name="enabled"
            value="true"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
        </AdminToggleField>
        <p className="text-muted-foreground text-xs">
          {type.explain} Turn it off to stop the offer here even when a wider rule has it
          on. Families who stop qualifying keep the saving for the rate-change notice
          period.
        </p>
        {overMargin.length ? (
          <p role="status" className="text-sm text-warning">
            {percentLabel(basisPoints)} is more than the academy margin on{' '}
            {overMargin.map((share) => share.name).join(', ')}. Those lessons would lose
            money. Families still get the full saving.
          </p>
        ) : null}
      </div>
    </>
  );
}

/** ADR-023: automatic offers and how they combine, on the Discounts page. */
export function AutomaticOffersSection({
  data,
  publish,
}: {
  data: BillingSettingsOverviewVM;
  publish: PublishBillingSetting;
}) {
  const names: Names = {
    subjects: data.subjects,
    tutors: data.tutors ?? [],
    classrooms: data.classrooms ?? [],
  };
  const shares = marginShares(data);
  const combinations = data.offerCombinations ?? [];
  const combination = currentOf(combinations);
  return (
    <>
      <Section<AutomaticOfferRowVM>
        title="Automatic offers"
        description="Families get these without a code once they qualify. They come out of the academy margin and never reduce tutor pay. The most specific rule wins: classroom, then tutor in a subject, then tutor, then subject, then everyone."
        addLabel="New offer rule"
        changeTitle="Change offer rule"
        submitLabel="Publish offer rule"
        today={data.today}
        rows={data.automaticOffers ?? []}
        rowName={(row) => `${row.label} for ${offerTarget(row, names)}`}
        empty="No automatic offers. Families see no offer prompts until you add one."
        columns={[
          {
            header: 'Offer',
            cell: (row) => (
              <span className="flex flex-col">
                <span className="font-medium">{row.label}</span>
                <span className="text-muted-foreground text-xs">
                  {OFFER_TYPES[row.offerType].name}
                </span>
              </span>
            ),
          },
          { header: 'Applies to', cell: (row) => offerTarget(row, names) },
          {
            header: 'Rule',
            cell: (row) =>
              row.enabled
                ? `${row.minCount}+ ${OFFER_TYPES[row.offerType].count} · ${percentLabel(row.basisPoints)} off`
                : muted('Off here'),
          },
        ]}
        onSubmit={(fields) => {
          const scope = text(fields, 'scope') as AutomaticOfferScope;
          return publish('/pricing/offers', {
            ...dated(fields),
            offerType: text(fields, 'offerType'),
            scope,
            subjectId:
              scope === 'subject' || scope === 'tutor_subject'
                ? text(fields, 'subjectId')
                : undefined,
            tutorProfileId:
              scope === 'tutor' || scope === 'tutor_subject'
                ? text(fields, 'tutorProfileId')
                : undefined,
            classroomId: scope === 'classroom' ? text(fields, 'classroomId') : undefined,
            enabled: text(fields, 'enabled') === 'true',
            minCount: Number(text(fields, 'minCount')),
            basisPoints: toBasisPoints(text(fields, 'percent')),
            label: text(fields, 'label'),
          });
        }}
      >
        {(seed) => <OfferFields seed={seed} names={names} shares={shares} />}
      </Section>

      <Section<OfferCombinationRowVM>
        title="When several offers apply"
        description="How automatic offers combine on one lesson. Hand-set discounts above always add on top."
        addLabel={combinations.length ? 'Change' : 'Set how offers combine'}
        changeTitle="Change how offers combine"
        submitLabel="Publish"
        today={data.today}
        rows={combinations}
        newSeed={combination}
        rowName={() => 'how offers combine'}
        empty="Only the largest offer applies."
        columns={[
          {
            header: 'Rule',
            cell: (row) =>
              row.mode === 'best_single'
                ? 'Only the largest offer'
                : `Add them up, at most ${percentLabel(row.capBasisPoints)} off`,
          },
        ]}
        onSubmit={(fields) =>
          publish('/pricing/offer-combination', {
            ...dated(fields),
            mode: text(fields, 'mode'),
            capBasisPoints: toBasisPoints(text(fields, 'capPercent') || '20'),
          })
        }
      >
        {(seed) => (
          <>
            <Select
              label="Combine"
              name="mode"
              defaultValue={seed?.mode ?? 'best_single'}
              options={[
                { value: 'best_single', label: 'Only the largest offer (simplest)' },
                { value: 'add_up', label: 'Add them up, to a limit' },
              ]}
            />
            <Field
              label="Limit when adding up"
              name="capPercent"
              type="number"
              min="1"
              step="0.01"
              suffix="%"
              defaultValue={(seed?.capBasisPoints ?? 2000) / 100}
            />
          </>
        )}
      </Section>
    </>
  );
}
