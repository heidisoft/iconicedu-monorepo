import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { TutorPayRequestVM } from '@iconicedu/shared-types';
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
  lines: [],
  needsReview: false,
  note: 'Colombo',
  status: 'pending' as const,
  createdAt: '2026-12-18T10:00:00.000Z',
  decidedAt: null,
  decisionReason: null,
  approvedCurrency: null,
  approvedHourlyRateMinor: null,
  approvedEffectiveMonth: null,
  billingCurrency: 'USD',
  subjects: [
    { subjectId: 's1', subject: 'Elementary Math', baseMinutes: 60 },
    { subjectId: 's2', subject: 'Middle School Math', baseMinutes: 60 },
  ],
};

const api = (asked: TutorPayRequestVM = request) => ({
  listPending: vi.fn().mockResolvedValueOnce([asked]).mockResolvedValueOnce([]),
  approve: vi.fn().mockResolvedValue({
    request: { ...request, status: 'approved' },
    rates: [
      {
        subjectId: 's1',
        subject: 'Elementary Math',
        gradeIds: null,
        hourlyRateMinor: 180_000,
      },
      {
        subjectId: 's2',
        subject: 'Middle School Math',
        gradeIds: null,
        hourlyRateMinor: 180_000,
      },
    ],
    paidInOtherCurrency: true,
  }),
  decline: vi.fn().mockResolvedValue({ ...request, status: 'declined' }),
});

const NOW = new Date('2026-12-18T12:00:00Z');

it('approves the pay at the amount staff settle on, and says how families are priced (ADR-027)', async () => {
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
      /Approved Nimal's pay from 2026-12: Elementary Math LKR\s?1,800\.00 an hour, Middle School Math LKR\s?1,800\.00 an hour\. Families pay their pay converted at the month’s rate plus the academy’s margin/,
    ),
  ).toBeInTheDocument();
  expect(client.approve).toHaveBeenCalledWith('request-1', {
    currency: 'LKR',
    hourlyRateMinor: 180_000,
    effectiveMonth: '2026-12',
    reason: 'Agreed on the call',
  });
});

it('sets a different hourly rate for one subject, such as middle school', async () => {
  const client = api();
  client.approve.mockResolvedValue({
    request: { ...request, status: 'approved' },
    rates: [
      {
        subjectId: 's1',
        subject: 'Elementary Math',
        gradeIds: null,
        hourlyRateMinor: 200_000,
      },
      {
        subjectId: 's2',
        subject: 'Middle School Math',
        gradeIds: null,
        hourlyRateMinor: 300_000,
      },
    ],
    paidInOtherCurrency: false,
  });
  render(<TutorPayRequestsPanel orgId="org-1" api={client} now={NOW} />);
  await screen.findByText(/Asked for/);
  // Elementary left empty uses the hourly rate above; the same amount as it isn't sent.
  await userEvent.type(screen.getByLabelText('Middle School Math'), '3000');
  await userEvent.type(screen.getByLabelText(/Reason/), 'Agreed by level');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(
    await screen.findByText(/Middle School Math LKR\s?3,000\.00 an hour\./),
  ).toBeInTheDocument();
  expect(client.approve).toHaveBeenCalledWith('request-1', {
    currency: 'LKR',
    hourlyRateMinor: 200_000,
    lines: [{ subjectId: 's2', gradeIds: null, hourlyRateMinor: 300_000 }],
    effectiveMonth: '2026-12',
    reason: 'Agreed by level',
  });
});

it('shows rates by grade that need review, and lets staff correct one (ADR-043 §2)', async () => {
  const client = api({
    ...request,
    needsReview: true,
    lines: [
      {
        subjectId: 's1',
        subject: 'Elementary Math',
        gradeIds: ['grade_1', 'grade_2'],
        hourlyRateMinor: 150_000,
      },
    ],
  });
  render(<TutorPayRequestsPanel orgId="org-1" api={client} now={NOW} />);
  expect(await screen.findByText('Needs review')).toBeInTheDocument();
  expect(screen.getByText(/no tutor rate range in LKR/)).toBeInTheDocument();
  const line = screen.getByLabelText('Elementary Math, Grade 1 to Grade 2');
  expect(line).toHaveValue('1500');
  await userEvent.clear(line);
  await userEvent.type(line, '1600');
  await userEvent.type(screen.getByLabelText(/Reason/), 'Agreed');
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(client.approve).toHaveBeenCalledWith('request-1', {
    currency: 'LKR',
    hourlyRateMinor: 200_000,
    lines: [
      { subjectId: 's1', gradeIds: ['grade_1', 'grade_2'], hourlyRateMinor: 160_000 },
    ],
    effectiveMonth: '2026-12',
    reason: 'Agreed',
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
