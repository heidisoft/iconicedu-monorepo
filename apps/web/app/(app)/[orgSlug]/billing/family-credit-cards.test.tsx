import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FamilyBillingAccountVM } from '@iconicedu/shared-types';

import { AddCreditCard } from '@iconicedu/web/app/(app)/[orgSlug]/billing/family-credit-cards';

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
