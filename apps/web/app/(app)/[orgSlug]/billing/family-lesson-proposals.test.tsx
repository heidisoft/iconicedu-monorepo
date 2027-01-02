import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  LESSON_PROPOSAL_COPY,
  type FamilyLessonProposalVM,
} from '@iconicedu/shared-types';

import { FamilyLessonProposals } from './family-lesson-proposals';

const proposal = (
  over: Partial<FamilyLessonProposalVM> = {},
): FamilyLessonProposalVM => ({
  proposalId: 'p-1',
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  tutorName: 'Tia',
  status: 'awaiting_family',
  note: 'Exam next week',
  paymentOption: 'lesson_credit',
  currency: 'USD',
  createdAt: '2027-01-04T12:00:00Z',
  expiresAt: '2027-01-06T10:00:00Z',
  declineReason: null,
  times: [
    {
      timeId: 't-1',
      startAt: '2027-01-07T10:00:00Z',
      endAt: '2027-01-07T11:00:00Z',
      status: 'proposed',
      priceMinor: 4500,
    },
    {
      timeId: 't-2',
      startAt: '2027-01-08T10:00:00Z',
      endAt: '2027-01-08T11:00:00Z',
      status: 'proposed',
      priceMinor: 4500,
    },
  ],
  creditAvailableMinor: 6000,
  paysOnAcceptance: false,
  canAnswer: true,
  ...over,
});

function setup(proposals: FamilyLessonProposalVM[]) {
  const api = {
    lessonProposals: vi.fn().mockResolvedValue({ proposals }),
    acceptLessonProposal: vi.fn(),
    declineLessonProposal: vi.fn().mockResolvedValue(proposal({ status: 'declined' })),
  };
  const pay = vi.fn();
  const refreshBilling = vi.fn().mockResolvedValue(undefined);
  render(
    <FamilyLessonProposals
      api={api}
      familyId="f-1"
      returnPath="/org/billing"
      pay={pay}
      refreshBilling={refreshBilling}
    />,
  );
  return { api, pay, refreshBilling };
}

beforeEach(() => vi.clearAllMocks());

it('shows nothing when no proposal is waiting', async () => {
  const { api } = setup([proposal({ canAnswer: false, status: 'accepted' })]);
  await waitFor(() => expect(api.lessonProposals).toHaveBeenCalledWith('f-1'));
  expect(screen.queryByText(/proposed/)).toBeNull();
});

it('asks for what credit does not cover and opens the payment', async () => {
  const { api, pay } = setup([proposal()]);
  expect(await screen.findByText('Tia proposed 2 extra lessons')).toBeInTheDocument();
  expect(screen.getByText('Exam next week')).toBeInTheDocument();
  expect(
    screen.getByText(/\$90\.00 in all\. \$60\.00 from your credit; \$30\.00 to pay now/),
  ).toBeInTheDocument();
  const result = {
    outcome: 'payment_required',
    proposal: proposal({ status: 'awaiting_payment' }),
    amountMinor: 3000,
    checkout: { kind: 'redirect', url: 'https://checkout.test/1' },
  };
  api.acceptLessonProposal.mockResolvedValue(result);
  await userEvent.click(screen.getByRole('button', { name: 'Pay $30.00 and accept' }));
  await waitFor(() =>
    expect(api.acceptLessonProposal).toHaveBeenCalledWith('f-1', 'p-1', {
      timeIds: ['t-1', 't-2'],
      returnPath: '/org/billing',
      ui: 'in_page',
    }),
  );
  expect(pay).toHaveBeenCalledWith(result, expect.any(Function));
});

it('accepts some of the lessons from credit', async () => {
  const { api, refreshBilling } = setup([proposal()]);
  const friday = await screen.findAllByRole('checkbox');
  await userEvent.click(friday[1]!);
  expect(screen.getByText(LESSON_PROPOSAL_COPY.creditNote)).toBeInTheDocument();
  api.acceptLessonProposal.mockResolvedValue({
    outcome: 'booked',
    proposal: proposal({ status: 'accepted', canAnswer: false }),
  });
  await userEvent.click(screen.getByRole('button', { name: 'Accept 1 extra lesson' }));
  await waitFor(() =>
    expect(api.acceptLessonProposal).toHaveBeenCalledWith(
      'f-1',
      'p-1',
      expect.objectContaining({ timeIds: ['t-1'] }),
    ),
  );
  expect(await screen.findByText(/1 extra lesson booked/)).toBeInTheDocument();
  expect(refreshBilling).toHaveBeenCalled();
});

it('tells pay-after families there is nothing to pay now', async () => {
  setup([proposal({ paymentOption: 'pay_after', creditAvailableMinor: 0 })]);
  expect(await screen.findByText(LESSON_PROPOSAL_COPY.payAfterNote)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Accept' })).toBeInTheDocument();
});

it('declines with a note for the tutor', async () => {
  const { api } = setup([proposal()]);
  await userEvent.click(await screen.findByRole('button', { name: 'Decline' }));
  await userEvent.type(screen.getByLabelText('Why you’re declining'), 'Busy that week');
  await userEvent.click(screen.getByRole('button', { name: 'Decline all' }));
  await waitFor(() =>
    expect(api.declineLessonProposal).toHaveBeenCalledWith(
      'f-1',
      'p-1',
      'Busy that week',
    ),
  );
});
