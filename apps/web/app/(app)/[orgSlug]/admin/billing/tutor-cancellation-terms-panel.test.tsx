import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TutorCancellationTermsPanel } from './tutor-cancellation-terms-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

it.each([
  ['Approve', 'approved', /Approved Sam Tutor's cancellation terms/],
  ['Decline', 'declined', /Declined Sam Tutor's cancellation terms/],
])('%s sends the decision with its reason (ADR-020)', async (button, decision, done) => {
  const api = {
    listPending: vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'terms-1',
          tutorProfileId: 'tutor-1',
          tutorDisplayName: 'Sam Tutor',
          submittedAt: '2026-12-13T10:00:00.000Z',
          lateCancelAllowancePerMonth: 1,
          lateMovesCount: true,
          current: null,
        },
      ])
      .mockResolvedValueOnce([]),
    decide: vi.fn().mockResolvedValue({ status: decision }),
  };
  render(<TutorCancellationTermsPanel orgId="org-1" api={api} />);
  expect(
    await screen.findByText(/One late cancellation forgiven a month. Late moves count/),
  ).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/Reason/), 'Because');
  await userEvent.click(screen.getByRole('button', { name: button }));
  expect(await screen.findByText(done)).toBeInTheDocument();
  expect(api.decide).toHaveBeenCalledWith('terms-1', { decision, reason: 'Because' });
  expect(
    await screen.findByText('No cancellation terms are waiting.'),
  ).toBeInTheDocument();
});
