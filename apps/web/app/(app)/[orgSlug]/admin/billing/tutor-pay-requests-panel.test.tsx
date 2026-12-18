import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { TutorPayRequestsPanel } from './tutor-pay-requests-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const request = {
  id: 'request-1',
  tutorProfileId: 'tutor-1',
  tutorDisplayName: 'Nimal',
  currency: 'LKR',
  hourlyRateMinor: 200_000,
  note: 'Colombo',
  status: 'pending' as const,
  createdAt: '2026-12-18T10:00:00.000Z',
  decidedAt: null,
  decisionReason: null,
  approvedCurrency: null,
  approvedHourlyRateMinor: null,
  approvedEffectiveMonth: null,
  billingCurrency: 'USD',
};

const api = () => ({
  listPending: vi.fn().mockResolvedValueOnce([request]).mockResolvedValueOnce([]),
  approve: vi.fn().mockResolvedValue({
    request: { ...request, status: 'approved' },
    rates: [
      { subjectId: 's1', subject: 'Algebra', amount: 180_000 },
      { subjectId: 's2', subject: 'Biology', amount: 135_000 },
    ],
    needsFamilyPrice: true,
  }),
  decline: vi.fn().mockResolvedValue({ ...request, status: 'declined' }),
});

const NOW = new Date('2026-12-18T12:00:00Z');

it('approves the pay at the amount staff settle on, and says a family price is needed (ADR-026)', async () => {
  const client = api();
  render(<TutorPayRequestsPanel orgId="org-1" api={client} now={NOW} />);
  expect(
    await screen.findByText(/Asked for LKR\s?2,000\.00 an hour, paid in LKR/),
  ).toBeInTheDocument();
  const hourly = screen.getByLabelText('Hourly rate');
  await userEvent.clear(hourly);
  await userEvent.type(hourly, '1800');
  await userEvent.type(screen.getByLabelText(/Reason/), 'Agreed on the call');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(
    await screen.findByText(
      /Approved Nimal's pay: LKR\s?1,800\.00 an hour from 2026-12, a rate in 2 subjects\. Set a family price/,
    ),
  ).toBeInTheDocument();
  expect(client.approve).toHaveBeenCalledWith('request-1', {
    currency: 'LKR',
    hourlyRateMinor: 180_000,
    effectiveMonth: '2026-12',
    reason: 'Agreed on the call',
  });
});

it('declines with a reason the tutor sees', async () => {
  const client = api();
  render(<TutorPayRequestsPanel orgId="org-1" api={client} now={NOW} />);
  await screen.findByText(/Asked for/);
  await userEvent.type(screen.getByLabelText(/Reason/), 'Above the range');
  await userEvent.click(screen.getByRole('button', { name: 'Decline' }));
  expect(await screen.findByText(/Declined Nimal's pay request/)).toBeInTheDocument();
  expect(client.decline).toHaveBeenCalledWith('request-1', 'Above the range');
});
