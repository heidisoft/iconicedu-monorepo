import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  autoReloadConsentText,
  type FamilyBillingAccountVM,
} from '@iconicedu/shared-types';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { FamilyCreditPanel } from './family-credit-panel';

const s = makeBillingStyles(lightColors);

function account(
  overrides: Partial<FamilyBillingAccountVM> = {},
): FamilyBillingAccountVM {
  return {
    currency: 'USD',
    availableCreditMinor: 2_000,
    promoCreditMinor: 0,
    reservedCreditMinor: 0,
    totalDueMinor: 0,
    openItems: [],
    documents: [],
    payments: [],
    savedCard: {
      id: 'card-1',
      brand: 'visa',
      last4: '4242',
      expMonth: 4,
      expYear: 2030,
      autopay: false,
      autopayPaused: false,
    },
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
    ...overrides,
  };
}

function renderPanel(acct = account()) {
  const handlers = {
    onAddCredit: jest.fn(),
    onSaveAutoReload: jest.fn(),
    onSaveCardOnWeb: jest.fn(),
  };
  render(<FamilyCreditPanel account={acct} busy={false} s={s} {...handlers} />);
  return handlers;
}

describe('FamilyCreditPanel', () => {
  it('adds a suggested amount of credit', () => {
    const { onAddCredit } = renderPanel();
    fireEvent.press(screen.getByText('$90.00'));
    fireEvent.press(screen.getByText('Add $90.00'));
    expect(onAddCredit).toHaveBeenCalledWith(9_000);
  });

  it('turns on auto-reload with the suggested amounts after consent', () => {
    const { onSaveAutoReload } = renderPanel();
    const amounts = {
      thresholdMinor: 4_500,
      reloadMinor: 18_000,
      weeklyCapMinor: 36_000,
    };
    const consent = autoReloadConsentText({ currency: 'USD', ...amounts });
    fireEvent.press(screen.getByText('Turn on auto-reload'));
    expect(onSaveAutoReload).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText(consent));
    fireEvent.press(screen.getByText('Turn on auto-reload'));
    expect(onSaveAutoReload).toHaveBeenCalledWith({
      currency: 'USD',
      enabled: true,
      ...amounts,
      consentText: consent,
    });
  });

  it('shows weekly use and a pause, and sends families without a card to the web', () => {
    renderPanel(
      account({
        autoReload: {
          enabled: true,
          thresholdMinor: 4_500,
          reloadMinor: 18_000,
          weeklyCapMinor: 36_000,
          spentThisWeekMinor: 18_000,
          holdReason: 'paused',
          consentedAt: '2027-02-01T00:00:00Z',
        },
      }),
    );
    expect(screen.getByText(/\$180\.00 of \$360\.00 used/)).toBeTruthy();
    expect(screen.getByText(/Paused after failed charges/)).toBeTruthy();

    const { onSaveCardOnWeb } = renderPanel(account({ savedCard: null }));
    fireEvent.press(screen.getByText('Save a card on the web to use it'));
    expect(onSaveCardOnWeb).toHaveBeenCalled();
  });
});
