import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  autoReloadConsentText,
  type FamilyBillingAccountVM,
} from '@iconicedu/shared-types';

import {
  AddCreditCard,
  AutoReloadCard,
} from '@iconicedu/web/app/(app)/[orgSlug]/billing/family-credit-cards';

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

describe('AddCreditCard', () => {
  it('adds a suggested amount, or any amount within the limits', async () => {
    const onAddCredit = vi.fn();
    render(<AddCreditCard account={account()} busy={null} onAddCredit={onAddCredit} />);

    expect(screen.getByText(/Your weekly lessons cost \$45\.00/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add $180.00' }));
    expect(onAddCredit).toHaveBeenLastCalledWith(18_000);

    await userEvent.click(screen.getByRole('button', { name: '$90.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add $90.00' }));
    expect(onAddCredit).toHaveBeenLastCalledWith(9_000);

    await userEvent.type(screen.getByLabelText('Other amount'), '5');
    expect(
      (screen.getByRole('button', { name: 'Add credit' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await userEvent.type(screen.getByLabelText('Other amount'), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Add $50.00' }));
    expect(onAddCredit).toHaveBeenLastCalledWith(5_000);
  });
});

describe('AutoReloadCard', () => {
  it('needs a saved card first', async () => {
    const onSaveCard = vi.fn();
    render(
      <AutoReloadCard
        account={account({ savedCard: null })}
        busy={null}
        onSaveCard={onSaveCard}
        onSave={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Save a card to use auto-reload' }),
    );
    expect(onSaveCard).toHaveBeenCalled();
  });

  it('starts from the suggested amounts and turns on only after consent naming them', async () => {
    const onSave = vi.fn();
    render(
      <AutoReloadCard
        account={account()}
        busy={null}
        onSaveCard={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(
      (screen.getByLabelText('When credit drops below') as HTMLInputElement).value,
    ).toBe('45');
    const turnOn = screen.getByRole('button', { name: 'Turn on auto-reload' });
    expect((turnOn as HTMLButtonElement).disabled).toBe(true);

    await userEvent.clear(screen.getByLabelText('Weekly maximum'));
    await userEvent.type(screen.getByLabelText('Weekly maximum'), '200');
    const amounts = {
      thresholdMinor: 4_500,
      reloadMinor: 18_000,
      weeklyCapMinor: 20_000,
    };
    const consent = autoReloadConsentText({ currency: 'USD', ...amounts });
    expect(consent).toContain('$200.00 in any 7 days');
    await userEvent.click(screen.getByLabelText(consent));
    await userEvent.click(turnOn);
    expect(onSave).toHaveBeenCalledWith({
      currency: 'USD',
      enabled: true,
      ...amounts,
      consentText: consent,
    });
  });

  it('shows the weekly use and why it is held, and turns off', async () => {
    const onSave = vi.fn();
    render(
      <AutoReloadCard
        account={account({
          autoReload: {
            enabled: true,
            thresholdMinor: 4_500,
            reloadMinor: 18_000,
            weeklyCapMinor: 36_000,
            spentThisWeekMinor: 36_000,
            holdReason: 'weekly_cap',
            consentedAt: '2027-02-01T00:00:00Z',
          },
        })}
        busy={null}
        onSaveCard={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(
      screen.getByText(/Adds \$180\.00 when credit drops below \$45\.00/),
    ).toBeTruthy();
    expect(screen.getByText(/\$360\.00 of \$360\.00 used/)).toBeTruthy();
    expect(screen.getByText(/Weekly maximum reached/)).toBeTruthy();
    await userEvent.click(screen.getByRole('switch'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ currency: 'USD', enabled: false }),
    );
  });
});
