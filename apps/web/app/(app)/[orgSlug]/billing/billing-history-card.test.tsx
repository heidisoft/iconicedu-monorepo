import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { FamilyBillingAccountVM } from '@iconicedu/shared-types';
import { BillingHistoryCard } from './billing-history-card';

it('says a credit note was credited, and only a bill is to pay', () => {
  const document = {
    status: 'issued',
    currency: 'USD',
    dueDate: null,
    subtotalMinor: 2000,
    totalDueMinor: 2000,
  };
  const account = {
    currency: 'USD',
    documents: [
      { ...document, id: 'bill', kind: 'lessons_bill', number: 12 },
      { ...document, id: 'note', kind: 'credit_note', number: 13, totalDueMinor: 0 },
    ],
    payments: [],
  } as unknown as FamilyBillingAccountVM;
  render(
    <BillingHistoryCard
      api={{ creditHistory: vi.fn(), statement: vi.fn(), statementPdf: vi.fn() }}
      familyId="family-1"
      account={account}
      refunds={[]}
    />,
  );
  const [bill, note] = screen.getAllByRole('listitem');
  expect(within(bill!).getByText(/To pay/)).toBeTruthy();
  expect(within(note!).getByText(/Credited/)).toBeTruthy();
  expect(within(note!).queryByText(/To pay/)).toBeNull();
});
