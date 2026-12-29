import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { FamilyBillingAccountVM } from '@iconicedu/shared-types';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { lightColors } from '@/lib/theme';
import { LessonCreditCard } from './lesson-credit-card';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/lib/theme').lightColors }),
}));

const account: FamilyBillingAccountVM = {
  currency: 'USD',
  availableCreditMinor: 2_000,
  promoCreditMinor: 0,
  reservedCreditMinor: 0,
  totalDueMinor: 0,
  openItems: [],
  documents: [],
  payments: [],
  savedCard: null,
  autoReload: null,
  creditLimits: {
    topUpMinMinor: 1_000,
    topUpMaxMinor: 100_000,
    weeklyCapMaxMinor: 200_000,
    maxReloadsPerDay: 1,
    weeklyLessonsMinor: 4_500,
    presetsMinor: [9_000, 18_000, 36_000],
    suggested: { thresholdMinor: 4_500, reloadMinor: 18_000, weeklyCapMinor: 36_000 },
  },
};

function show(props: Partial<React.ComponentProps<typeof LessonCreditCard>> = {}) {
  const onAddCredit = jest.fn();
  render(
    <LessonCreditCard
      account={account}
      classrooms={[]}
      canAdd
      busy={false}
      onAddCredit={onAddCredit}
      s={makeBookingStyles(lightColors)}
      {...props}
    />,
  );
  return onAddCredit;
}
const choose = (name: string | RegExp) =>
  fireEvent.press(screen.getByRole('radio', { name }));
const pay = () => fireEvent.press(screen.getByText('Continue to payment'));

it('adds a suggested amount, with nothing on top (ADR-040 §6)', () => {
  const onAddCredit = show();
  choose('$90.00, About 2 weeks');
  expect(screen.getByText('Total due')).toBeTruthy();
  expect(screen.queryByText(/card processing fee/)).toBeNull();
  pay();
  expect(onAddCredit).toHaveBeenCalledWith(9_000);
});

it('takes another amount within the academy’s limits', () => {
  const onAddCredit = show();
  choose('Other, Any amount');
  fireEvent.changeText(screen.getByLabelText('Other amount'), '5');
  pay();
  expect(onAddCredit).not.toHaveBeenCalled();
  expect(screen.getByText('Enter an amount from $10.00 to $1,000.00.')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Other amount'), '25.50');
  pay();
  expect(onAddCredit).toHaveBeenCalledWith(2_550);
});

it('says what the chosen amount earns, and how much to add for less (ADR-024)', () => {
  show({
    bonus: {
      label: 'Top-up bonus',
      basisPoints: 500,
      minAmountMinor: 18_000,
      usedThisMonth: false,
    },
  });
  expect(
    screen.getByText('Top-up bonus: you get $9.00 extra credit with this top-up.'),
  ).toBeTruthy();
  expect(screen.getByText('+$9.00')).toBeTruthy();
  choose(/^\$90\.00/);
  expect(
    screen.getByText(
      'Top-up bonus: add $180.00 or more to get 5% extra credit, once a month.',
    ),
  ).toBeTruthy();
});

it('is left out for a family with no credit and no way to add it', () => {
  show({ canAdd: false, account: { ...account, availableCreditMinor: 0 } });
  expect(screen.queryByText('Lesson credit')).toBeNull();
});
