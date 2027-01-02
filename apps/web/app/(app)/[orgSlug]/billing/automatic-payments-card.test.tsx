import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  type AutoReloadVM,
  type FamilyBillingAccountVM,
  type SavedCardVM,
} from '@iconicedu/shared-types';

import { AutomaticPaymentsCard } from '@iconicedu/web/app/(app)/[orgSlug]/billing/automatic-payments-card';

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

const withCard = (card: Partial<SavedCardVM>) => ({
  savedCard: { ...account().savedCard!, ...card },
});

const reload = (over: Partial<AutoReloadVM> = {}): AutoReloadVM => ({
  enabled: true,
  thresholdMinor: 4_500,
  reloadMinor: 18_000,
  weeklyCapMinor: 36_000,
  spentThisWeekMinor: 18_000,
  holdReason: null,
  consentedAt: '2027-02-01T00:00:00Z',
  ...over,
});

const bill = (dueDate: string) => ({
  kind: 'document' as const,
  id: dueDate,
  outstandingMinor: 13_000,
  dueDate,
  description: 'Bill',
});

function show(overrides: Partial<FamilyBillingAccountVM> = {}) {
  const on = {
    onSaveCard: vi.fn(),
    onRemoveCard: vi.fn(),
    onAutopay: vi.fn(),
    onAutoReload: vi.fn(),
  };
  render(<AutomaticPaymentsCard account={account(overrides)} busy={null} {...on} />);
  return on;
}

const autopay = () => screen.getByRole('switch', { name: 'Autopay for bills' });
const autoReload = () => screen.getByRole('switch', { name: 'Auto-reload for credit' });

describe('AutomaticPaymentsCard', () => {
  it('asks for a card first, then opens the terms of what was being turned on', async () => {
    const on = {
      onSaveCard: vi.fn(),
      onRemoveCard: vi.fn(),
      onAutopay: vi.fn(),
      onAutoReload: vi.fn(),
    };
    const card = (overrides: Partial<FamilyBillingAccountVM>) => (
      <AutomaticPaymentsCard account={account(overrides)} busy={null} {...on} />
    );
    const { rerender } = render(card({ savedCard: null }));
    await userEvent.click(autopay());
    expect(on.onSaveCard).toHaveBeenCalledTimes(1);
    expect(autopay()).not.toBeChecked();
    rerender(card({}));
    expect(screen.getByLabelText(AUTOPAY_CONSENT_TEXT)).toBeInTheDocument();
    expect(on.onAutopay).not.toHaveBeenCalled();
  });

  it('saves a card on its own without opening any terms', async () => {
    const { onSaveCard } = show({ savedCard: null });
    await userEvent.click(screen.getByRole('button', { name: 'Save a card' }));
    expect(onSaveCard).toHaveBeenCalled();
    expect(screen.queryByLabelText(AUTOPAY_CONSENT_TEXT)).toBeNull();
  });

  it('changes the card, and asks for autopay again because a new card starts without it', async () => {
    const on = {
      onSaveCard: vi.fn(),
      onRemoveCard: vi.fn(),
      onAutopay: vi.fn(),
      onAutoReload: vi.fn(),
    };
    const { rerender } = render(
      <AutomaticPaymentsCard
        account={account(withCard({ autopay: true }))}
        busy={null}
        {...on}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Change card' }));
    expect(on.onSaveCard).toHaveBeenCalled();
    rerender(
      <AutomaticPaymentsCard
        account={account(withCard({ id: 'card-2', autopay: false }))}
        busy={null}
        {...on}
      />,
    );
    expect(screen.getByLabelText(AUTOPAY_CONSENT_TEXT)).toBeInTheDocument();
  });

  it('turns autopay on only after consent, and off at once', async () => {
    const { onAutopay } = show();
    await userEvent.click(autopay());
    expect(onAutopay).not.toHaveBeenCalled();
    expect(autopay()).not.toBeChecked();
    const turnOn = screen.getByRole('button', { name: 'Turn on autopay' });
    expect(turnOn).toBeDisabled();
    await userEvent.click(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
    await userEvent.click(turnOn);
    expect(onAutopay).toHaveBeenCalledWith(true);
  });

  it('closes the terms without changing anything when switched back', async () => {
    const { onAutopay } = show();
    await userEvent.click(autopay());
    await userEvent.click(autopay());
    expect(screen.queryByLabelText(AUTOPAY_CONSENT_TEXT)).toBeNull();
    expect(onAutopay).not.toHaveBeenCalled();
  });

  it('says what autopay charges next, and turns off', async () => {
    const { onAutopay } = show({
      ...withCard({ autopay: true }),
      openItems: [bill('2999-01-01')],
    });
    expect(screen.getByText('Charges $130.00 on Jan 1.')).toBeInTheDocument();
    await userEvent.click(autopay());
    expect(onAutopay).toHaveBeenCalledWith(false);
  });

  it('says when a charge is already due', () => {
    show({ ...withCard({ autopay: true }), openItems: [bill('2020-01-01')] });
    expect(screen.getByText('Charges $130.00 within a day.')).toBeInTheDocument();
  });

  it('asks for consent again after autopay paused on failed charges', async () => {
    const { onAutopay } = show(withCard({ autopay: true, autopayPaused: true }));
    expect(screen.getByText('Paused')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(AUTOPAY_CONSENT_TEXT));
    await userEvent.click(screen.getByRole('button', { name: 'Turn autopay back on' }));
    expect(onAutopay).toHaveBeenCalledWith(true);
  });

  it('turns auto-reload on with consent naming the amounts', async () => {
    const { onAutoReload } = show();
    await userEvent.click(autoReload());
    expect(screen.getByLabelText('When credit drops below')).toHaveValue('45');
    const turnOn = screen.getByRole('button', { name: 'Turn on auto-reload' });
    expect(turnOn).toBeDisabled();
    await userEvent.clear(screen.getByLabelText('Weekly maximum'));
    await userEvent.type(screen.getByLabelText('Weekly maximum'), '200');
    const amounts = {
      thresholdMinor: 4_500,
      reloadMinor: 18_000,
      weeklyCapMinor: 20_000,
    };
    const consentText = autoReloadConsentText({ currency: 'USD', ...amounts });
    await userEvent.click(screen.getByLabelText(consentText));
    await userEvent.click(turnOn);
    expect(onAutoReload).toHaveBeenCalledWith({
      currency: 'USD',
      enabled: true,
      ...amounts,
      consentText,
    });
  });

  it('shows weekly use and the limit reached, and turns auto-reload off', async () => {
    const { onAutoReload } = show({
      autoReload: reload({ spentThisWeekMinor: 36_000, holdReason: 'weekly_cap' }),
    });
    expect(
      screen.getByText(/Adds \$180\.00 when credit drops below \$45\.00/),
    ).toBeInTheDocument();
    expect(screen.getByText(/\$360\.00 of \$360\.00 used/)).toBeInTheDocument();
    expect(screen.getByText(/Weekly maximum reached/)).toBeInTheDocument();
    expect(screen.queryByText('Paused')).toBeNull();
    await userEvent.click(autoReload());
    expect(onAutoReload).toHaveBeenCalledWith(
      expect.objectContaining({ currency: 'USD', enabled: false }),
    );
  });

  it('says why auto-reload is paused, and that removing the card stops it', async () => {
    const { onRemoveCard } = show({ autoReload: reload({ holdReason: 'paused' }) });
    expect(screen.getByText('Paused')).toBeInTheDocument();
    expect(screen.getByText(/Paused after failed charges/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Review and turn back on' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Removing this card turns automatic payments off.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove card' }));
    expect(onRemoveCard).toHaveBeenCalledWith('card-1');
  });
});
