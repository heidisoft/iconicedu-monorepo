import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { PastDueOverviewVM } from '@iconicedu/shared-types';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { PastDuePanel } from './past-due-panel';
import { BillingActionsProvider } from './billing-actions';
import { ClassroomBillingLink } from '../../s/[channelId]/classroom-billing-link';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const overview: PastDueOverviewVM = {
  classrooms: [
    {
      enrollmentId: 'enrollment-1',
      familyId: 'family-1',
      familyName: 'Rivera family',
      learnerName: 'Leo',
      classroomTitle: 'Piano',
      paymentOption: 'pay_after',
      status: 'active',
      currency: 'USD',
      pastDueMinor: 16000,
      oldestDueDate: '2026-11-10',
      pastGrace: true,
      lastDecision: null,
    },
  ],
  approvals: [
    {
      holdId: 'hold-1',
      familyId: 'family-1',
      familyName: 'Rivera family',
      learnerName: 'Maya',
      requestedByAccountId: 'guardian-1',
      termsVersion: 'pay-after-v1',
      requestedAt: '2026-12-06T10:00:00.000Z',
      expiresAt: '2026-12-06T10:20:00.000Z',
      pastDueMinor: 16000,
      currency: 'USD',
    },
  ],
};

function ops() {
  return {
    pastDue: vi.fn().mockResolvedValue(overview),
    decidePastDue: vi.fn().mockResolvedValue({ enrollmentId: 'enrollment-1' }),
    enforcePastDue: vi
      .fn()
      .mockResolvedValue({ enrollmentId: 'enrollment-1', status: 'paused' }),
    approvePastDueBooking: vi
      .fn()
      .mockResolvedValue({ holdId: 'hold-1', confirmed: false }),
    declinePastDueBooking: vi
      .fn()
      .mockResolvedValue({ holdId: 'hold-1', declined: true }),
  } as unknown as BillingOperationsApi & Record<string, ReturnType<typeof vi.fn>>;
}

it('filters the past-due table by type and restores both types on clear', async () => {
  const user = userEvent.setup();
  render(<PastDuePanel ops={ops()} />);
  expect(screen.getByRole('table', { name: 'Past due' })).toBeInTheDocument();
  expect(await screen.findByText('Past-due classroom')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'All types' }));
  await user.click(
    await screen.findByRole('option', { name: 'Bookings awaiting approval' }),
  );
  await user.keyboard('{Escape}');
  expect(screen.queryByText('Past-due classroom')).toBeNull();
  expect(screen.getByText('Booking awaiting approval')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear Type' }));
  expect(screen.getByText('Past-due classroom')).toBeInTheDocument();
});

it('pauses a past-due classroom until a date, through its schedule (TASK-017)', async () => {
  const api = ops();
  render(<PastDuePanel ops={api} />);
  expect(await screen.findByText('Past grace')).toBeTruthy();
  const pause = screen.getByRole('button', { name: 'Pause lessons' });
  // A paused classroom is only released, so Release is not offered yet.
  expect(screen.queryByRole('button', { name: 'Release (lessons continue)' })).toBeNull();
  await userEvent.type(screen.getAllByLabelText('Reason')[0]!, 'Unpaid after grace');
  // Pausing needs the date lessons resume.
  expect(pause).toHaveProperty('disabled', true);
  await userEvent.type(
    screen.getByLabelText('Lessons resume on (for a pause)'),
    '2027-02-01',
  );
  await userEvent.click(pause);
  await waitFor(() =>
    expect(api.enforcePastDue).toHaveBeenCalledWith('enrollment-1', {
      decision: 'pause',
      reason: 'Unpaid after grace',
      resumeOn: '2027-02-01',
      operationKey: expect.stringMatching(/^past-due:/),
    }),
  );
  expect(api.decidePastDue).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Move to lesson credit' }));
  await waitFor(() =>
    expect(api.decidePastDue).toHaveBeenLastCalledWith(
      'enrollment-1',
      expect.objectContaining({
        decision: 'move_to_credit',
        operationKey: expect.stringMatching(/^past-due:/),
      }),
    ),
  );
});

it('approves a pay-after booking from a past-due family (TASK-023)', async () => {
  const api = ops();
  render(<PastDuePanel ops={api} />);
  await userEvent.type(
    await screen.findByLabelText('Reason for your decision'),
    'Payment plan agreed',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Approve booking' }));
  await waitFor(() =>
    expect(api.approvePastDueBooking).toHaveBeenCalledWith(
      'hold-1',
      'Payment plan agreed',
    ),
  );
  expect(
    await screen.findByText(
      'Approved. The time is no longer held, so the family books again.',
    ),
  ).toBeTruthy();
});

it('declines a pay-after booking from a past-due family with a reason (TASK-023)', async () => {
  const api = ops();
  render(<PastDuePanel ops={api} />);
  const decline = await screen.findByRole('button', { name: 'Decline booking' });
  expect(decline).toHaveProperty('disabled', true);
  await userEvent.type(
    screen.getByLabelText('Reason for your decision'),
    'Balance unpaid since October',
  );
  await userEvent.click(decline);
  await waitFor(() =>
    expect(api.declinePastDueBooking).toHaveBeenCalledWith(
      'hold-1',
      'Balance unpaid since October',
    ),
  );
  expect(
    await screen.findByText(
      'Declined. The time is released and the family has been told.',
    ),
  ).toBeTruthy();
  expect(api.approvePastDueBooking).not.toHaveBeenCalled();
});

it('links a billing guardian from a classroom to Billing with what it costs (TASK-022)', async () => {
  const api = {
    myFamilies: vi.fn().mockResolvedValue({
      families: [
        { familyId: 'family-0', displayName: 'Other', canManageBilling: false },
        { familyId: 'family-1', displayName: 'Lee', canManageBilling: true },
      ],
      orgSlug: 'iconic',
    }),
    summary: vi.fn().mockResolvedValue({
      familyId: 'family-1',
      onlinePayments: true,
      accounts: [],
      classrooms: [
        {
          enrollmentId: 'enrollment-1',
          classroomId: 'room-1',
          classroomTitle: 'Algebra',
          learnerName: 'Maya',
          currency: 'USD',
          paymentOption: 'pay_after',
          status: 'active',
          lessonPriceMinor: 4000,
        },
      ],
    }),
  };
  render(
    <ClassroomBillingLink
      orgId="org-1"
      orgSlug="iconic"
      classroomId="room-1"
      api={api}
    />,
  );
  const link = await screen.findByRole('link', { name: 'Billing for this classroom' });
  expect(link.getAttribute('href')).toBe(
    '/iconic/billing?family=family-1&classroom=room-1',
  );
  expect(screen.getByText('Pay after lessons · $40.00 a lesson')).toBeTruthy();
  expect(api.summary).toHaveBeenCalledTimes(1);
});

it('shows past-due families read-only without day-to-day billing', async () => {
  const VIEW_ONLY = {
    view: true,
    operate: false,
    refund: false,
    close: false,
    settings: false,
  };
  render(
    <BillingActionsProvider value={VIEW_ONLY}>
      <PastDuePanel ops={ops()} />
    </BillingActionsProvider>,
  );
  expect((await screen.findAllByText(/Rivera family/)).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: 'Approve booking' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Decline booking' })).toBeNull();
  expect(screen.queryByLabelText('Reason')).toBeNull();
  expect(screen.queryByLabelText('Lessons resume on (for a pause)')).toBeNull();
});
