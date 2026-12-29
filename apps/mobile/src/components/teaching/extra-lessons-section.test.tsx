import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EXTRA_LESSONS_DEFAULTS, LESSON_PROPOSAL_COPY } from '@iconicedu/shared-types';
import {
  fetchLessonProposalOptions,
  fetchTutorLessonProposals,
  proposeLessons,
  withdrawLessonProposal,
} from '@/lib/api/lesson-proposals';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { lightColors } from '@/lib/theme';
import { ExtraLessonsSection } from './extra-lessons-section';

jest.mock('@/lib/api/lesson-proposals', () => ({
  fetchTutorLessonProposals: jest.fn(),
  fetchLessonProposalOptions: jest.fn(),
  proposeLessons: jest.fn(),
  withdrawLessonProposal: jest.fn(),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/lib/theme').lightColors }),
}));

const s = makeBookingStyles(lightColors);
const list = fetchTutorLessonProposals as jest.Mock;
const options = fetchLessonProposalOptions as jest.Mock;
const propose = proposeLessons as jest.Mock;
const withdraw = withdrawLessonProposal as jest.Mock;

const classroom = {
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  allowed: true,
};
const sent = {
  proposalId: 'p-1',
  enrollmentId: 'e-1',
  classroomId: 'c-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ana',
  tutorName: 'Tia',
  status: 'awaiting_family',
  note: null,
  paymentOption: 'lesson_credit',
  currency: 'USD',
  createdAt: '2999-01-04T12:00:00Z',
  expiresAt: '2999-01-05T10:00:00Z',
  declineReason: null,
  times: [
    {
      timeId: 't-1',
      startAt: '2999-01-08T10:00:00Z',
      endAt: '2999-01-08T11:00:00Z',
      status: 'proposed',
      priceMinor: null,
    },
  ],
};

let client: QueryClient;
function show() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <ExtraLessonsSection orgId="org-1" s={s} />
    </QueryClientProvider>,
  );
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => client?.clear());

describe('ExtraLessonsSection', () => {
  it('says when the academy has not turned it on', async () => {
    list.mockResolvedValue({
      classrooms: [{ ...classroom, allowed: false }],
      proposals: [],
    });
    options.mockResolvedValue({
      unavailable: 'not_allowed',
      durationMinutes: 0,
      settings: EXTRA_LESSONS_DEFAULTS,
      options: [],
    });
    show();
    fireEvent.press(await screen.findByLabelText('Algebra · Ana'));
    expect(await screen.findByText(LESSON_PROPOSAL_COPY.notAllowed)).toBeTruthy();
  });

  it('proposes within the weekly limit and withdraws', async () => {
    list
      .mockResolvedValueOnce({ classrooms: [classroom], proposals: [] })
      .mockResolvedValue({ classrooms: [classroom], proposals: [sent] });
    options.mockResolvedValue({
      unavailable: null,
      durationMinutes: 60,
      settings: { ...EXTRA_LESSONS_DEFAULTS, weeklyLimit: 2 },
      options: [
        { startAt: '2999-01-08T10:00:00Z', endAt: '2999-01-08T11:00:00Z', weekUsed: 1 },
        { startAt: '2999-01-09T10:00:00Z', endAt: '2999-01-09T11:00:00Z', weekUsed: 1 },
      ],
    });
    propose.mockResolvedValue(sent);
    withdraw.mockResolvedValue({ ...sent, status: 'withdrawn' });
    show();
    fireEvent.press(await screen.findByLabelText('Algebra · Ana'));
    const times = await screen.findAllByRole('checkbox');
    fireEvent.press(times[0]!);
    // One used this week and one chosen: the week is full.
    expect(screen.getAllByRole('checkbox')[1]!.props.accessibilityState.disabled).toBe(
      true,
    );
    fireEvent.press(screen.getByText('Propose 1 extra lesson'));
    await waitFor(() =>
      expect(propose).toHaveBeenCalledWith('org-1', 'e-1', {
        startAts: ['2999-01-08T10:00:00Z'],
        note: undefined,
        operationKey: expect.stringMatching(/^lesson-proposal:/),
      }),
    );
    expect(await screen.findByText('Sent to the family.')).toBeTruthy();
    fireEvent.press(await screen.findByLabelText('Withdraw'));
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith('org-1', 'p-1'));
  });
});
