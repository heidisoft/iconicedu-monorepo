import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLASS_OFFER_COPY, type TutorClassOffersVM } from '@iconicedu/shared-types';
import {
  fetchClassOfferTimes,
  fetchTutorClassOffers,
  offerClass,
  withdrawClassOffer,
} from '@/lib/api/class-offers';
import { makeBookingStyles } from '@/lib/billing/booking-screen-styles';
import { lightColors } from '@/lib/theme';
import { NewClassSection, weekStartIn } from './new-class-section';

jest.mock('@/lib/api/class-offers', () => ({
  fetchTutorClassOffers: jest.fn(),
  fetchClassOfferTimes: jest.fn(),
  offerClass: jest.fn(),
  withdrawClassOffer: jest.fn(),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: jest.requireActual('@/lib/theme').lightColors }),
}));

const s = makeBookingStyles(lightColors);
const list = fetchTutorClassOffers as jest.Mock;
const times = fetchClassOfferTimes as jest.Mock;
const offer = offerClass as jest.Mock;
const withdraw = withdrawClassOffer as jest.Mock;

const data = (over: Partial<TutorClassOffersVM> = {}): TutorClassOffersVM => ({
  families: [{ familyId: 'f-1', label: 'Ana’s family', hasWaitingOffer: false }],
  subjects: [{ subjectId: 'sub-1', name: 'Maths', allowed: true }],
  grades: [{ gradeId: 'g-3', label: 'Grade 3' }],
  timezone: 'UTC',
  offers: [],
  ...over,
});
const slot = {
  firstLessonAt: '2999-01-07T10:00:00Z',
  endAt: '2999-01-07T11:00:00Z',
  recurrenceWeekday: 'monday',
  recurrenceLocalTime: '10:00',
  lessonCount: 4,
};

let client: QueryClient;
function show() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <NewClassSection orgId="org-1" s={s} />
    </QueryClientProvider>,
  );
}

async function pickAll() {
  fireEvent.press(await screen.findByLabelText('Ana’s family'));
  fireEvent.press(screen.getByLabelText('Maths'));
  fireEvent.press(screen.getByLabelText('Grade 3'));
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => client?.clear());

describe('weekStartIn', () => {
  it('gives the Monday of the week in the time zone', () => {
    // Sunday 2026-12-27 23:30 UTC is already Monday in Auckland.
    const now = new Date('2026-12-27T23:30:00Z');
    expect(weekStartIn('UTC', 0, now)).toBe('2026-12-21');
    expect(weekStartIn('Pacific/Auckland', 0, now)).toBe('2026-12-28');
    expect(weekStartIn('UTC', 1, now)).toBe('2026-12-28');
  });
});

describe('NewClassSection', () => {
  it('says when the academy has not turned it on', async () => {
    list.mockResolvedValue(
      data({ subjects: [{ subjectId: 'sub-1', name: 'Maths', allowed: false }] }),
    );
    show();
    expect(await screen.findByText(CLASS_OFFER_COPY.notAllowed)).toBeTruthy();
  });

  it('points to the invitation link with no families yet', async () => {
    list.mockResolvedValue(data({ families: [] }));
    show();
    expect(await screen.findByText(/share your invitation link/)).toBeTruthy();
  });

  it('offers a weekly time with a name hint', async () => {
    list.mockResolvedValue(data());
    times.mockResolvedValue({
      unavailable: null,
      durationMinutes: 60,
      timezone: 'UTC',
      times: [slot],
    });
    offer.mockResolvedValue({ status: 'awaiting_family' });
    show();
    await pickAll();
    fireEvent.press(await screen.findByLabelText(/weekly, 4 lessons/));
    fireEvent.changeText(
      screen.getByLabelText('The child’s first name, if you know it'),
      ' Bo ',
    );
    fireEvent.press(screen.getByText('Offer this class'));
    expect(await screen.findByText('Sent to the family.')).toBeTruthy();
    expect(offer).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        familyId: 'f-1',
        subjectId: 'sub-1',
        gradeId: 'g-3',
        firstLessonAt: slot.firstLessonAt,
        childNameHint: 'Bo',
        note: undefined,
      }),
    );
  });

  it('explains why there are no times', async () => {
    list.mockResolvedValue(data());
    times.mockResolvedValue({
      unavailable: 'no_tutor_hours',
      durationMinutes: 60,
      timezone: 'UTC',
      times: [],
    });
    show();
    await pickAll();
    expect(await screen.findByText(/No weekly times/)).toBeTruthy();
    expect(screen.getByText('Offer this class')).toBeTruthy();
  });

  it('withdraws a waiting offer', async () => {
    list.mockResolvedValue(
      data({
        offers: [
          {
            offerId: 'o-1',
            familyLabel: 'Ana’s family',
            status: 'awaiting_family',
            subjectId: 'sub-1',
            subjectName: 'Maths',
            gradeId: 'g-3',
            gradeLabel: 'Grade 3',
            tutorName: 'Tia',
            firstLessonAt: slot.firstLessonAt,
            durationMinutes: 60,
            recurrenceWeekday: 'monday',
            recurrenceLocalTime: '10:00',
            recurrenceTimezone: 'UTC',
            lessonCount: 4,
            childNameHint: null,
            note: null,
            createdAt: '2999-01-01T10:00:00Z',
            expiresAt: '2999-01-03T10:00:00Z',
            declineReason: null,
            learnerName: null,
            holdId: null,
          },
        ],
      }),
    );
    withdraw.mockResolvedValue(undefined);
    show();
    fireEvent.press(await screen.findByText('Withdraw'));
    expect(await screen.findByText(/Withdrawn/)).toBeTruthy();
    expect(withdraw).toHaveBeenCalledWith('org-1', 'o-1');
  });
});
