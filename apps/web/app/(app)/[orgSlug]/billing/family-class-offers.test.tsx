import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { CLASS_OFFER_COPY, type FamilyClassOfferVM } from '@iconicedu/shared-types';

import { FamilyClassOffers } from './family-class-offers';

const offer = (over: Partial<FamilyClassOfferVM> = {}): FamilyClassOfferVM => ({
  offerId: 'o-1',
  status: 'awaiting_family',
  subjectId: 's-1',
  subjectName: 'Algebra',
  gradeId: 'grade-7',
  gradeLabel: 'Grade 7',
  tutorName: 'Tia',
  firstLessonAt: '2027-01-13T10:00:00Z',
  durationMinutes: 60,
  recurrenceWeekday: 'WE',
  recurrenceLocalTime: '10:00',
  recurrenceTimezone: 'UTC',
  lessonCount: 8,
  childNameHint: 'Maya',
  note: 'Ana said her sister would like help too.',
  createdAt: '2027-01-04T12:00:00Z',
  expiresAt: '2027-01-06T12:00:00Z',
  declineReason: null,
  learnerName: null,
  holdId: null,
  familyId: 'f-1',
  canAnswer: true,
  children: [
    {
      learnerProfileId: 'ana',
      displayName: 'Ana',
      gradeLabel: 'Grade 6',
      unavailable: 'has_class',
    },
    {
      learnerProfileId: 'maya',
      displayName: 'Maya',
      gradeLabel: 'Grade 7',
      unavailable: null,
    },
  ],
  ...over,
});

function setup(offers: FamilyClassOfferVM[]) {
  const api = {
    classOffers: vi.fn().mockResolvedValue({ offers }),
    chooseClassOfferChild: vi
      .fn()
      .mockResolvedValue({ offer: offer({ status: 'chosen' }), holdId: 'hold-1' }),
    declineClassOffer: vi.fn().mockResolvedValue(offer({ status: 'declined' })),
  };
  const openBooking = vi.fn();
  render(<FamilyClassOffers api={api} familyId="f-1" openBooking={openBooking} />);
  return { api, openBooking };
}

beforeEach(() => vi.clearAllMocks());

it('shows nothing when no tutor has offered a class', async () => {
  const { api } = setup([]);
  await waitFor(() => expect(api.classOffers).toHaveBeenCalledWith('f-1'));
  expect(screen.queryByRole('region', { name: 'New classes offered' })).toBeNull();
});

it('books the offer for the one child who can take it, in Book a class', async () => {
  const { api, openBooking } = setup([offer()]);
  expect(await screen.findByText('Tia offered a new Algebra class')).toBeTruthy();
  expect(screen.getByText(/the tutor was told “Maya”/)).toBeTruthy();
  // Ana already has this class; Maya is the only choice, so she is chosen.
  expect(screen.getByText(new RegExp(CLASS_OFFER_COPY.hasClass))).toBeTruthy();
  expect((screen.getByRole('radio', { name: /^Ana/ }) as HTMLInputElement).disabled).toBe(
    true,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Book for Maya' }));
  expect(api.chooseClassOfferChild).toHaveBeenCalledWith('f-1', 'o-1', 'maya');
  expect(openBooking).toHaveBeenCalledWith('hold-1');
});

it('chooses a child added from the offer straight away', async () => {
  const opened = vi.fn();
  window.addEventListener('iconicedu:open-user-settings', opened);
  const { api, openBooking } = setup([offer({ children: [] })]);
  await userEvent.click(await screen.findByRole('button', { name: 'Add a child' }));
  expect((opened.mock.calls[0]![0] as CustomEvent).detail).toEqual({
    tab: 'family',
    action: 'add-child',
  });
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('iconicedu:add-child-profile-finished', {
        detail: { learnerProfileId: 'leo' },
      }),
    );
  });
  await waitFor(() =>
    expect(api.chooseClassOfferChild).toHaveBeenCalledWith('f-1', 'o-1', 'leo'),
  );
  expect(openBooking).toHaveBeenCalledWith('hold-1');
  window.removeEventListener('iconicedu:open-user-settings', opened);
});

it('declines with Not now, and shows why a booking couldn’t start', async () => {
  const { api } = setup([offer()]);
  api.chooseClassOfferChild.mockRejectedValueOnce(
    new Error('This tutor doesn’t teach Maya’s grade.'),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Book for Maya' }));
  expect(await screen.findByText('This tutor doesn’t teach Maya’s grade.')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
  expect(api.declineClassOffer).toHaveBeenCalledWith('f-1', 'o-1');
});

it('takes the family back to a booking they started', async () => {
  const { openBooking } = setup([
    offer({ status: 'chosen', canAnswer: false, holdId: 'hold-9', learnerName: 'Maya' }),
  ]);
  await userEvent.click(await screen.findByRole('button', { name: 'Finish booking' }));
  expect(openBooking).toHaveBeenCalledWith('hold-9');
});
