import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  CLASS_OFFER_COPY,
  type ClassOfferTimesVM,
  type TutorClassOfferVM,
  type TutorClassOffersVM,
} from '@iconicedu/shared-types';

import { NewClassPanel, weekStartIn } from './new-class-panel';

const view = (over: Partial<TutorClassOffersVM> = {}): TutorClassOffersVM => ({
  families: [{ familyId: 'f-1', label: 'Ana’s family', hasWaitingOffer: false }],
  subjects: [{ subjectId: 's-1', name: 'Algebra', allowed: true }],
  grades: [
    { gradeId: 'grade-6', label: 'Grade 6' },
    { gradeId: 'grade-7', label: 'Grade 7' },
  ],
  timezone: 'UTC',
  offers: [],
  ...over,
});
const times: ClassOfferTimesVM = {
  unavailable: null,
  durationMinutes: 60,
  timezone: 'UTC',
  times: [
    {
      firstLessonAt: '2027-01-13T10:00:00Z',
      endAt: '2027-01-13T11:00:00Z',
      recurrenceWeekday: 'WE',
      recurrenceLocalTime: '10:00',
      lessonCount: 8,
    },
  ],
};
const sent: TutorClassOfferVM = {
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
  note: null,
  createdAt: '2027-01-04T12:00:00Z',
  expiresAt: '2027-01-06T12:00:00Z',
  declineReason: null,
  learnerName: null,
  holdId: null,
  familyLabel: 'Ana’s family',
};

function setup(listed = view()) {
  const api = {
    list: vi.fn().mockResolvedValue(listed),
    times: vi.fn().mockResolvedValue(times),
    offer: vi.fn().mockResolvedValue(sent),
    withdraw: vi.fn().mockResolvedValue({ ...sent, status: 'withdrawn' }),
  };
  render(<NewClassPanel api={api} />);
  return api;
}

beforeEach(() => vi.clearAllMocks());

it('finds Monday of the week in the tutor’s time zone', () => {
  // Sunday 23:30 UTC is already Monday in Auckland.
  const sunday = new Date('2027-01-10T23:30:00Z');
  expect(weekStartIn('UTC', 0, sunday)).toBe('2027-01-04');
  expect(weekStartIn('Pacific/Auckland', 0, sunday)).toBe('2027-01-11');
  expect(weekStartIn('UTC', 2, sunday)).toBe('2027-01-18');
});

it('says when the academy has not turned it on for any subject', async () => {
  setup(view({ subjects: [{ subjectId: 's-1', name: 'Algebra', allowed: false }] }));
  expect(await screen.findByText(CLASS_OFFER_COPY.notAllowed)).toBeTruthy();
});

it('points to the invitation link when the tutor teaches no family yet', async () => {
  setup(view({ families: [] }));
  expect(await screen.findByText(/share your invitation link/)).toBeTruthy();
});

it('offers a weekly time for the grade the family gave', async () => {
  const api = setup();
  await screen.findByRole('option', { name: 'Ana’s family' });
  const [family, subject, grade] = screen.getAllByRole('combobox');
  await userEvent.selectOptions(family!, 'f-1');
  await userEvent.selectOptions(subject!, 's-1');
  await userEvent.selectOptions(grade!, 'grade-7');
  await waitFor(() =>
    expect(api.times).toHaveBeenCalledWith(
      expect.objectContaining({ familyId: 'f-1', subjectId: 's-1', gradeId: 'grade-7' }),
    ),
  );
  await userEvent.click(await screen.findByRole('radio', { name: /weekly, 8 lessons/ }));
  await userEvent.type(
    screen.getByLabelText('The child’s first name, if you know it (optional)'),
    'Maya',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Offer this class' }));
  expect(api.offer).toHaveBeenCalledWith(
    expect.objectContaining({
      familyId: 'f-1',
      subjectId: 's-1',
      gradeId: 'grade-7',
      firstLessonAt: '2027-01-13T10:00:00Z',
      childNameHint: 'Maya',
    }),
  );
  expect(await screen.findByText('Sent to the family.')).toBeTruthy();
});

it('lists the tutor’s offers and withdraws a waiting one', async () => {
  const api = setup(view({ offers: [sent] }));
  expect(await screen.findByText('Algebra · Ana’s family')).toBeTruthy();
  expect(screen.getByText(CLASS_OFFER_COPY.status.awaiting_family)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
  expect(api.withdraw).toHaveBeenCalledWith('o-1');
});
