import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  formatCalendarDate,
  type AutoReloadVM,
  type FamilyBillingAccountVM,
  type SavedCardVM,
} from '@iconicedu/shared-types';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { lightColors } from '@/lib/theme';
import { AutomaticPaymentsCard } from './automatic-payments-card';

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/lib/theme').lightColors }),
}));

const s = makeBookingStyles(lightColors);
const CARD: SavedCardVM = {
  id: 'card-1',
  brand: 'visa',
  last4: '4242',
  expMonth: 4,
  expYear: 2030,
  autopay: false,
  autopayPaused: false,
};
const AMOUNTS = { thresholdMinor: 4_500, reloadMinor: 18_000, weeklyCapMinor: 36_000 };
const RELOAD: AutoReloadVM = {
  enabled: true,
  ...AMOUNTS,
  spentThisWeekMinor: 18_000,
  holdReason: null,
  consentedAt: '2027-02-01T00:00:00Z',
};

function show(savedCard: SavedCardVM | null, autoReload: AutoReloadVM | null = null) {
  const account: FamilyBillingAccountVM = {
    currency: 'USD',
    availableCreditMinor: 0,
    promoCreditMinor: 0,
    reservedCreditMinor: 0,
    totalDueMinor: 13_000,
    openItems: [
      {
        kind: 'document',
        id: 'doc-1',
        outstandingMinor: 13_000,
        dueDate: '2999-01-01',
        description: 'January bill',
      },
    ],
    documents: [],
    payments: [],
    savedCard,
    autoReload,
    creditLimits: {
      topUpMinMinor: 1_000,
      topUpMaxMinor: 100_000,
      weeklyCapMaxMinor: 200_000,
      maxReloadsPerDay: 1,
      weeklyLessonsMinor: 4_500,
      presetsMinor: [9_000, 18_000, 36_000],
      suggested: AMOUNTS,
    },
  };
  const handlers = {
    onSaveCard: jest.fn(),
    onRemoveCard: jest.fn(),
    onAutopay: jest.fn(),
    onAutoReload: jest.fn(),
  };
  render(<AutomaticPaymentsCard account={account} busy={false} s={s} {...handlers} />);
  return handlers;
}

const toggle = (label: string, on: boolean) =>
  fireEvent(screen.getByLabelText(label), 'valueChange', on);

it('turns autopay on only after its terms are accepted', () => {
  const { onAutopay } = show(CARD);
  toggle('Autopay for bills', true);
  // It never looks on before it is.
  expect(screen.getByLabelText('Autopay for bills').props.value).toBe(false);
  fireEvent.press(screen.getByText('Turn on autopay'));
  expect(onAutopay).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
  fireEvent.press(screen.getByText('Turn on autopay'));
  expect(onAutopay).toHaveBeenCalledWith(true);
});

it('says what autopay charges next and turns off at once', () => {
  const { onAutopay } = show({ ...CARD, autopay: true });
  expect(
    screen.getByText(`Charges $130.00 on ${formatCalendarDate('2999-01-01')}.`),
  ).toBeTruthy();
  toggle('Autopay for bills', false);
  expect(onAutopay).toHaveBeenCalledWith(false);
});

it('asks for consent again after failed charges', () => {
  const { onAutopay } = show({ ...CARD, autopay: true, autopayPaused: true });
  expect(screen.getByText('Paused')).toBeTruthy();
  fireEvent.press(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
  fireEvent.press(screen.getByText('Turn autopay back on'));
  expect(onAutopay).toHaveBeenCalledWith(true);
});

it('turns auto-reload on with the suggested amounts after consent', () => {
  const { onAutoReload } = show(CARD);
  toggle('Auto-reload for credit', true);
  const consentText = autoReloadConsentText({ currency: 'USD', ...AMOUNTS });
  fireEvent.press(screen.getByLabelText(consentText));
  // New amounts are new terms.
  fireEvent.changeText(screen.getByLabelText('Add'), '200');
  fireEvent.press(screen.getByText('Turn on auto-reload'));
  expect(onAutoReload).not.toHaveBeenCalled();
  fireEvent.changeText(screen.getByLabelText('Add'), '180');
  fireEvent.press(screen.getByLabelText(consentText));
  fireEvent.press(screen.getByText('Turn on auto-reload'));
  expect(onAutoReload).toHaveBeenCalledWith({
    currency: 'USD',
    enabled: true,
    ...AMOUNTS,
    consentText,
  });
});

it('shows the week’s use and why auto-reload stopped, and turns it off', () => {
  const { onAutoReload } = show(CARD, { ...RELOAD, holdReason: 'paused' });
  expect(screen.getByText(/\$180\.00 of \$360\.00 used/)).toBeTruthy();
  expect(screen.getByText(/Paused after failed charges/)).toBeTruthy();
  toggle('Auto-reload for credit', false);
  expect(onAutoReload).toHaveBeenCalledWith({
    currency: 'USD',
    enabled: false,
    ...AMOUNTS,
  });
});

it('saves a card first when there is none', () => {
  const { onSaveCard, onAutopay, onAutoReload } = show(null);
  fireEvent.press(screen.getByText('Save a card'));
  toggle('Autopay for bills', true);
  toggle('Auto-reload for credit', true);
  expect(onSaveCard).toHaveBeenCalledTimes(3);
  expect(onAutopay).not.toHaveBeenCalled();
  expect(onAutoReload).not.toHaveBeenCalled();
});

it('removes the card only once the guardian confirms', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const { onRemoveCard } = show({ ...CARD, autopay: true });
  fireEvent.press(screen.getByText('Remove card'));
  expect(onRemoveCard).not.toHaveBeenCalled();
  expect(alert.mock.calls[0]![1]).toBe('Automatic payments will be turned off.');
  alert.mock.calls[0]![2]!.find((button) => button.text === 'Remove')!.onPress!();
  expect(onRemoveCard).toHaveBeenCalledWith('card-1');
  alert.mockRestore();
});
