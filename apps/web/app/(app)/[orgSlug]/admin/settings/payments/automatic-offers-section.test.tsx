import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { BillingSettingsOverviewVM } from '@iconicedu/shared-types';
import {
  AutomaticOffersSection,
  marginShares,
  offerRuleText,
} from './automatic-offers-section';

const data: BillingSettingsOverviewVM = {
  today: '2027-01-10',
  currency: 'USD',
  subjects: [
    { id: 'maths', name: 'Maths', missing: [] },
    { id: 'art', name: 'Art', missing: [] },
  ],
  families: [],
  tutors: [{ id: 'tutor-sam', name: 'Sam Lee' }],
  classrooms: [],
  settings: [],
  offerings: [],
  pricingDefaults: [
    {
      id: 'margin',
      effectiveFrom: '2027-01-01',
      current: true,
      kind: 'organization_margin',
      subjectId: null,
      currency: 'USD',
      amount: 2500,
      marginUnit: 'percentage',
    },
    {
      id: 'art-margin',
      effectiveFrom: '2027-01-01',
      current: true,
      kind: 'subject_margin',
      subjectId: 'art',
      currency: 'USD',
      amount: 1000,
      marginUnit: 'fixed',
    },
    {
      id: 'art-rate',
      effectiveFrom: '2027-01-01',
      current: true,
      kind: 'subject_rate',
      subjectId: 'art',
      currency: 'USD',
      amount: 9000,
      marginUnit: null,
    },
  ],
  rateBounds: [],
  discounts: [],
  automaticOffers: [
    {
      id: 'offer-a',
      effectiveFrom: '2027-01-01',
      current: true,
      offerType: 'family',
      scope: 'organization',
      subjectId: null,
      tutorProfileId: null,
      classroomId: null,
      enabled: true,
      minCount: 2,
      basisPoints: 1000,
      label: 'Family discount',
    },
    {
      id: 'offer-b',
      effectiveFrom: '2027-01-01',
      current: true,
      offerType: 'weekly_plan',
      scope: 'tutor',
      subjectId: null,
      tutorProfileId: 'tutor-sam',
      classroomId: null,
      enabled: false,
      minCount: 2,
      basisPoints: 1500,
      label: 'Weekly plan saving',
    },
  ],
  offerCombinations: [],
  taxRates: [],
  receiptIdentities: [],
  receiptDefaults: null,
};

it('works out the margin share of the family price for percentage and fixed margins', () => {
  expect(marginShares(data)).toEqual([
    { subjectId: 'maths', name: 'Maths', shareBps: 2000 },
    { subjectId: 'art', name: 'Art', shareBps: 1000 },
  ]);
});

it('lists offers by scope and publishes a tutor-in-subject rule', async () => {
  const user = userEvent.setup();
  const publish = vi.fn().mockResolvedValue(undefined);
  render(<AutomaticOffersSection data={data} publish={publish} />);

  expect(screen.getByText('2+ children in classes · 10% off')).toBeInTheDocument();
  expect(screen.getByText('Sam Lee')).toBeInTheDocument();
  expect(screen.getByText('Off here')).toBeInTheDocument();
  expect(screen.getByText('Only the largest offer applies.')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'New offer rule' }));
  const form = within(await screen.findByRole('form', { name: 'New offer rule' }));
  await user.selectOptions(form.getByLabelText('Applies to'), 'tutor_subject');
  await user.selectOptions(form.getByLabelText('Tutor'), 'tutor-sam');
  await user.selectOptions(form.getByLabelText('Subject'), 'maths');
  await user.clear(form.getByLabelText(/Qualifies at/));
  await user.type(form.getByLabelText(/Qualifies at/), '3');
  await user.type(form.getByLabelText('Reason for the change'), 'Sam’s spring offer');
  await user.click(form.getByRole('button', { name: 'Publish offer rule' }));

  expect(publish).toHaveBeenCalledWith('/pricing/offers', {
    effectiveFrom: '2027-01-10',
    reason: 'Sam’s spring offer',
    offerType: 'weekly_plan',
    scope: 'tutor_subject',
    subjectId: 'maths',
    tutorProfileId: 'tutor-sam',
    classroomId: undefined,
    enabled: true,
    minCount: 3,
    basisPoints: 1000,
    label: 'Weekly plan saving',
  });
});

it('warns when the saving is more than a subject’s margin, but still lets staff publish', async () => {
  const user = userEvent.setup();
  render(<AutomaticOffersSection data={data} publish={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'New offer rule' }));
  const form = within(await screen.findByRole('form', { name: 'New offer rule' }));
  // 10% equals Art's margin share: no loss yet.
  expect(form.queryByRole('status')).toBeNull();
  await user.clear(form.getByLabelText('Saving'));
  await user.type(form.getByLabelText('Saving'), '15');
  expect(form.getByRole('status')).toHaveTextContent(
    '15% is more than the academy margin on Art.',
  );
  await user.clear(form.getByLabelText('Saving'));
  await user.type(form.getByLabelText('Saving'), '25');
  expect(form.getByRole('status')).toHaveTextContent('on Maths, Art');
  await user.clear(form.getByLabelText('Saving'));
  await user.type(form.getByLabelText('Saving'), '5');
  expect(form.queryByRole('status')).toBeNull();
  expect(form.getByRole('button', { name: 'Publish offer rule' })).toBeEnabled();
});

it('describes monthly, welcome and top-up rules in words', () => {
  const base = data.automaticOffers![0]!;
  expect(
    offerRuleText(
      { ...base, offerType: 'monthly_lessons', minCount: 8, basisPoints: 500 },
      'USD',
    ),
  ).toBe('8+ lessons per child in a month · 5% back as credit');
  expect(offerRuleText({ ...base, offerType: 'new_child', minCount: 1 }, 'USD')).toBe(
    '10% off for 1 week',
  );
  expect(
    offerRuleText(
      { ...base, offerType: 'topup_bonus', basisPoints: 500, minAmountMinor: 20000 },
      'USD',
    ),
  ).toBe('5% extra on top-ups of USD 200.00 or more, once a month');
});

it('publishes an academy-wide top-up bonus with its smallest amount and no scope choice', async () => {
  const user = userEvent.setup();
  const publish = vi.fn().mockResolvedValue(undefined);
  render(<AutomaticOffersSection data={data} publish={publish} />);
  await user.click(screen.getByRole('button', { name: 'New offer rule' }));
  const form = within(await screen.findByRole('form', { name: 'New offer rule' }));
  await user.selectOptions(form.getByLabelText('Offer'), 'topup_bonus');
  expect(form.queryByLabelText('Applies to')).toBeNull();
  expect(form.queryByLabelText(/Qualifies at/)).toBeNull();
  const amount = form.getByLabelText(/Smallest top-up/);
  await user.clear(amount);
  await user.type(amount, '250');
  await user.clear(form.getByLabelText('Saving'));
  await user.type(form.getByLabelText('Saving'), '5');
  await user.type(form.getByLabelText('Reason for the change'), 'Spring bonus');
  await user.click(form.getByRole('button', { name: 'Publish offer rule' }));

  expect(publish).toHaveBeenCalledWith(
    '/pricing/offers',
    expect.objectContaining({
      offerType: 'topup_bonus',
      scope: 'organization',
      minCount: 1,
      minAmountMinor: 25000,
      basisPoints: 500,
      label: 'Top-up bonus',
    }),
  );
});
