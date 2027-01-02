import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffClassOfferVM } from '@iconicedu/shared-types';

import { ClassOffersPanel } from './class-offers-panel';

const offer = (over: Partial<StaffClassOfferVM> = {}): StaffClassOfferVM => ({
  offerId: 'o-1',
  status: 'awaiting_staff',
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
  familyId: 'f-1',
  familyName: 'Silva family',
  ...over,
});

function setup(offers: StaffClassOfferVM[], canReview = true) {
  const api = {
    list: vi.fn().mockResolvedValue({ offers, canReview }),
    approve: vi.fn().mockResolvedValue(offer({ status: 'awaiting_family' })),
    decline: vi.fn().mockResolvedValue(offer({ status: 'declined' })),
  };
  render(<ClassOffersPanel orgId="org-1" api={api} />);
  return api;
}

beforeEach(() => vi.clearAllMocks());

it('approves an offer waiting for staff, or declines it with a reason', async () => {
  const api = setup([offer()]);
  expect(await screen.findByText('Tia → Silva family')).toBeTruthy();
  expect(screen.getByText('For “Maya”')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
  expect(api.approve).toHaveBeenCalledWith('o-1');
  const decline = screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement;
  expect(decline.disabled).toBe(true);
  await userEvent.type(
    screen.getByLabelText('Reason for declining Tia offer'),
    'Maya joins a group class instead',
  );
  await userEvent.click(decline);
  expect(api.decline).toHaveBeenCalledWith('o-1', 'Maya joins a group class instead');
});

it('lists offers without review buttons for staff who may only view', async () => {
  setup(
    [offer(), offer({ offerId: 'o-2', status: 'booked', learnerName: 'Maya' })],
    false,
  );
  expect(await screen.findByText('Tia → Silva family · Maya')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
});
