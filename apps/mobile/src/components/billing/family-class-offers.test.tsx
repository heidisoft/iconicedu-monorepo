import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLASS_OFFER_COPY, type FamilyClassOfferVM } from '@iconicedu/shared-types';
import {
  chooseClassOfferChild,
  declineClassOffer,
  fetchFamilyClassOffers,
} from '@/lib/api/class-offers';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { FamilyClassOffers } from './family-class-offers';

jest.mock('@/lib/api/class-offers', () => ({
  fetchFamilyClassOffers: jest.fn(),
  chooseClassOfferChild: jest.fn(),
  declineClassOffer: jest.fn(),
}));

// The real sheet creates a child through the API; stand in with one button.
jest.mock('./add-child-sheet', () => ({
  AddChildSheet: ({
    visible,
    onCreated,
  }: {
    visible: boolean;
    onCreated: (child: { learnerProfileId: string; displayName: string }) => void;
  }) => {
    const { Text, TouchableOpacity } = jest.requireActual('react-native');
    return visible ? (
      <TouchableOpacity
        accessibilityRole="button"
        onPress={() => onCreated({ learnerProfileId: 'l-new', displayName: 'Bo' })}
      >
        <Text>Save new child</Text>
      </TouchableOpacity>
    ) : null;
  },
}));

const s = makeBillingStyles(lightColors);
const list = fetchFamilyClassOffers as jest.Mock;
const choose = chooseClassOfferChild as jest.Mock;
const decline = declineClassOffer as jest.Mock;

const offer = (over: Partial<FamilyClassOfferVM> = {}): FamilyClassOfferVM => ({
  offerId: 'o-1',
  familyId: 'f-1',
  status: 'awaiting_family',
  subjectId: 'sub-1',
  subjectName: 'Maths',
  gradeId: 'g-3',
  gradeLabel: 'Grade 3',
  tutorName: 'Tia',
  firstLessonAt: '2999-01-07T10:00:00Z',
  durationMinutes: 60,
  recurrenceWeekday: 'monday',
  recurrenceLocalTime: '10:00',
  recurrenceTimezone: 'UTC',
  lessonCount: 4,
  childNameHint: 'Bo',
  note: 'For the younger one',
  createdAt: '2999-01-01T10:00:00Z',
  expiresAt: '2999-01-03T10:00:00Z',
  declineReason: null,
  learnerName: null,
  holdId: null,
  canAnswer: true,
  children: [
    {
      learnerProfileId: 'l-ana',
      displayName: 'Ana',
      gradeLabel: 'Grade 6',
      unavailable: 'has_class',
    },
    {
      learnerProfileId: 'l-cy',
      displayName: 'Cy',
      gradeLabel: 'Grade 3',
      unavailable: null,
    },
  ],
  ...over,
});

let client: QueryClient;
const openBooking = jest.fn();
function show() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <FamilyClassOffers orgId="org-1" familyId="f-1" openBooking={openBooking} s={s} />
    </QueryClientProvider>,
  );
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => client?.clear());

describe('FamilyClassOffers', () => {
  it('shows nothing without an offer to answer', async () => {
    list.mockResolvedValue({ offers: [offer({ status: 'booked', canAnswer: false })] });
    show();
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByText('New classes offered')).toBeNull();
  });

  it('turns away a child who already has the class and books for the only one left', async () => {
    list.mockResolvedValue({ offers: [offer()] });
    choose.mockResolvedValue({ offer: offer({ status: 'chosen' }), holdId: 'h-1' });
    show();
    expect(await screen.findByText('Tia offered a new Maths class')).toBeTruthy();
    const ana = screen.getByLabelText(`Ana · ${CLASS_OFFER_COPY.hasClass}`);
    expect(ana.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByText('Book for Cy'));
    await waitFor(() => expect(openBooking).toHaveBeenCalledWith('h-1'));
    expect(choose).toHaveBeenCalledWith('org-1', 'f-1', 'o-1', 'l-cy');
  });

  it('books for a child added in place', async () => {
    list.mockResolvedValue({ offers: [offer()] });
    choose.mockResolvedValue({ offer: offer({ status: 'chosen' }), holdId: 'h-2' });
    show();
    fireEvent.press(await screen.findByText('+ Add a child'));
    fireEvent.press(screen.getByText('Save new child'));
    await waitFor(() => expect(openBooking).toHaveBeenCalledWith('h-2'));
    expect(choose).toHaveBeenCalledWith('org-1', 'f-1', 'o-1', 'l-new');
  });

  it('declines with Not now', async () => {
    list.mockResolvedValue({ offers: [offer()] });
    decline.mockResolvedValue(undefined);
    show();
    fireEvent.press(await screen.findByText('Not now'));
    await waitFor(() => expect(decline).toHaveBeenCalledWith('org-1', 'f-1', 'o-1'));
  });

  it('reopens the booking a chosen offer became', async () => {
    list.mockResolvedValue({
      offers: [
        offer({ status: 'chosen', canAnswer: false, holdId: 'h-9', learnerName: 'Cy' }),
      ],
    });
    show();
    fireEvent.press(await screen.findByText('Finish booking'));
    expect(openBooking).toHaveBeenCalledWith('h-9');
  });
});
