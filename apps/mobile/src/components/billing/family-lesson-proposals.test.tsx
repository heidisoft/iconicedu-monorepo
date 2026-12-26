import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  LESSON_PROPOSAL_COPY,
  type FamilyLessonProposalVM,
} from '@iconicedu/shared-types';
import {
  acceptLessonProposal,
  declineLessonProposal,
  fetchFamilyLessonProposals,
} from '@/lib/api/lesson-proposals';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { FamilyLessonProposals } from './family-lesson-proposals';

jest.mock('@/lib/api/lesson-proposals', () => ({
  fetchFamilyLessonProposals: jest.fn(),
  acceptLessonProposal: jest.fn(),
  declineLessonProposal: jest.fn(),
}));

const s = makeBillingStyles(lightColors);
const list = fetchFamilyLessonProposals as jest.Mock;
const accept = acceptLessonProposal as jest.Mock;
const decline = declineLessonProposal as jest.Mock;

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
  createdAt: '2999-01-04T12:00:00Z',
  expiresAt: '2999-01-06T10:00:00Z',
  declineReason: null,
  times: [
    {
      timeId: 't-1',
      startAt: '2999-01-07T10:00:00Z',
      endAt: '2999-01-07T11:00:00Z',
      status: 'proposed',
      priceMinor: 4500,
    },
    {
      timeId: 't-2',
      startAt: '2999-01-08T10:00:00Z',
      endAt: '2999-01-08T11:00:00Z',
      status: 'proposed',
      priceMinor: 4500,
    },
  ],
  creditAvailableMinor: 6000,
  paysOnAcceptance: false,
  canAnswer: true,
  ...over,
});

let client: QueryClient;
function show() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const pay = jest.fn().mockResolvedValue(undefined);
  const refreshBilling = jest.fn().mockResolvedValue(undefined);
  render(
    <QueryClientProvider client={client}>
      <FamilyLessonProposals
        orgId="org-1"
        familyId="f-1"
        returnPath="/org/billing"
        pay={pay}
        refreshBilling={refreshBilling}
        s={s}
      />
    </QueryClientProvider>,
  );
  return { pay, refreshBilling };
}

beforeEach(() => {
  list.mockReset();
  accept.mockReset();
  decline.mockReset();
});
afterEach(() => client?.clear());

describe('FamilyLessonProposals', () => {
  it('opens the payment for what credit does not cover', async () => {
    list.mockResolvedValue({ proposals: [proposal()] });
    const checkout = { kind: 'redirect', url: 'https://checkout.test/1' };
    accept.mockResolvedValue({
      outcome: 'payment_required',
      proposal: proposal({ status: 'awaiting_payment' }),
      amountMinor: 3000,
      checkout,
    });
    const { pay, refreshBilling } = show();
    expect(await screen.findByText('Tia proposed 2 extra lessons')).toBeTruthy();
    fireEvent.press(screen.getByText('Pay $30.00 and accept'));
    await waitFor(() => expect(pay).toHaveBeenCalledWith(checkout));
    expect(accept).toHaveBeenCalledWith('org-1', 'f-1', 'p-1', {
      timeIds: ['t-1', 't-2'],
      returnPath: '/org/billing',
      ui: 'in_page',
    });
    expect(refreshBilling).toHaveBeenCalled();
  });

  it('accepts one lesson from credit', async () => {
    list.mockResolvedValue({ proposals: [proposal()] });
    accept.mockResolvedValue({
      outcome: 'booked',
      proposal: proposal({ status: 'accepted' }),
    });
    const { pay } = show();
    const times = await screen.findAllByRole('checkbox');
    fireEvent.press(times[1]!);
    expect(screen.getByText(LESSON_PROPOSAL_COPY.creditNote)).toBeTruthy();
    fireEvent.press(screen.getByText('Accept 1 extra lesson'));
    await waitFor(() =>
      expect(accept).toHaveBeenCalledWith(
        'org-1',
        'f-1',
        'p-1',
        expect.objectContaining({ timeIds: ['t-1'] }),
      ),
    );
    expect(pay).not.toHaveBeenCalled();
  });

  it('declines with a note', async () => {
    list.mockResolvedValue({ proposals: [proposal()] });
    decline.mockResolvedValue(proposal({ status: 'declined' }));
    show();
    fireEvent.press(await screen.findByText('Decline'));
    fireEvent.changeText(screen.getByLabelText('Why you’re declining'), 'Busy');
    fireEvent.press(screen.getByText('Decline all'));
    await waitFor(() =>
      expect(decline).toHaveBeenCalledWith('org-1', 'f-1', 'p-1', 'Busy'),
    );
  });

  it('shows nothing when no proposal is waiting', async () => {
    list.mockResolvedValue({ proposals: [proposal({ canAnswer: false })] });
    show();
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByText(/proposed/)).toBeNull();
  });
});
