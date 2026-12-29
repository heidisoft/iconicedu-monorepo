import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CancellationTermsPanel } from './cancellation-terms-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

it('shows a declined request and sends new terms for approval (ADR-020)', async () => {
  const declined = {
    lateCancelAllowancePerMonth: 10,
    lateMovesCount: false,
    reason: 'Too many',
    decidedAt: '2026-12-13T10:00:00.000Z',
  };
  const api = {
    cancellationTerms: vi
      .fn()
      .mockResolvedValue({ approved: null, pending: null, declined }),
    submitCancellationTerms: vi.fn().mockResolvedValue({
      approved: null,
      pending: {
        lateCancelAllowancePerMonth: 2,
        lateMovesCount: true,
        submittedAt: '2026-12-13T11:00:00.000Z',
      },
      declined: null,
    }),
  };
  render(<CancellationTermsPanel api={api} />);
  expect(await screen.findByText(/Reason: Too many/)).toBeInTheDocument();
  expect(screen.getByText(/academy’s own settings apply/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Propose new terms' }));
  const allowance = screen.getByLabelText(/Late cancellations forgiven/);
  await userEvent.clear(allowance);
  await userEvent.type(allowance, '2');
  await userEvent.click(screen.getByLabelText(/Count late moves/));
  await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
  expect(
    await screen.findByText('Sent to the academy for approval.'),
  ).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.submitCancellationTerms).toHaveBeenCalledWith({
    lateCancelAllowancePerMonth: 2,
    lateMovesCount: true,
  });
  expect(screen.getByText(/2 late cancellations forgiven a month/)).toBeInTheDocument();
});
