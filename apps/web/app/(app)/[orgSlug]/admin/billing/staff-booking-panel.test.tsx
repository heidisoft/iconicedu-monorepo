import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingLookupsVM } from '@iconicedu/shared-types';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { addWeeks, searchStartOf } from '@iconicedu/web/lib/booking/booking.api';
import { StaffBookingPanel } from './staff-booking-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const SYDNEY = 'Australia/Sydney';
const lookups: BillingLookupsVM = {
  subjects: [
    { id: 'maths', name: 'Maths' },
    { id: 'english', name: 'English' },
  ],
  families: [
    {
      id: 'hines',
      name: 'Hines',
      guardians: [{ id: 'ana', name: 'Ana' }],
      learners: [{ id: 'andrea', name: 'Andrea' }],
      timezone: SYDNEY,
    },
    {
      id: 'rivera',
      name: 'Rivera',
      guardians: [],
      learners: [
        { id: 'leo', name: 'Leo' },
        { id: 'mia', name: 'Mia' },
      ],
      timezone: null,
    },
    { id: 'chen', name: 'Chen', guardians: [], learners: [], timezone: null },
  ],
  tutors: [{ id: 'sam', name: 'Sam' }],
  classrooms: [],
  enrollments: [],
};
const slot = (name: string) => ({
  tutor: { profileId: name, displayName: name },
  displayWeekday: 'MO',
  displayLocalTime: '17:00',
  currency: 'USD',
  firstLessonPriceMinor: 4500,
  lessons: [{ startAt: '2037-12-07T17:00:00Z' }],
  quoteVersion: 'q',
});
const found = (slots: unknown[], nextTutorCursor: string | null = null) => ({
  status: 'ready',
  weekStart: '2037-12-07',
  displayTimezone: SYDNEY,
  slots,
  nextTutorCursor,
});

const searchSlotsForFamily = vi.fn();
const holdForFamily = vi.fn();
const confirmPayAfterForFamily = vi.fn();
const open = async () => {
  const user = userEvent.setup();
  render(
    <StaffBookingPanel
      ops={
        {
          lookups: async () => lookups,
          searchSlotsForFamily,
          holdForFamily,
          confirmPayAfterForFamily,
        } as unknown as BillingOperationsApi
      }
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole('combobox', { name: 'Family' })).toBeEnabled(),
  );
  const pick = async (field: string, option: string) => {
    await user.click(screen.getByRole('combobox', { name: field }));
    await user.click(await screen.findByRole('option', { name: option }));
  };
  return { user, pick };
};

// jsdom has none, and the option list scrolls to its selection.
Element.prototype.scrollIntoView ??= () => {};

beforeEach(() => {
  vi.clearAllMocks();
  searchSlotsForFamily.mockReset().mockResolvedValue(found([slot('Sam')]));
});

it('searches as soon as family, learner and subject are known, in the family’s timezone', async () => {
  const { pick } = await open();
  expect(screen.getByRole('combobox', { name: 'Learner' })).toBeDisabled();
  expect(screen.queryByRole('group', { name: 'Days shown' })).toBeNull();

  await pick('Family', 'Hines');
  // The only learner is chosen already.
  expect(screen.getByRole('combobox', { name: 'Learner' })).toHaveTextContent('Andrea');
  expect(searchSlotsForFamily).not.toHaveBeenCalled();
  expect(screen.getByText('Choose a subject to see free times.')).toBeTruthy();

  await pick('Subject', 'Maths');
  expect(searchSlotsForFamily).toHaveBeenCalledExactlyOnceWith({
    learnerProfileId: 'andrea',
    subjectId: 'maths',
    weekStart: searchStartOf(new Date(), SYDNEY),
    displayTimezone: SYDNEY,
    tutorProfileId: undefined,
  });
  expect(await screen.findByRole('button', { name: /^Hold Sam/ })).toBeEnabled();
  expect(screen.getByRole('combobox', { name: 'Times shown in' })).toHaveTextContent(
    'Australia/Sydney (family’s)',
  );
});

it('steps through weeks and narrows to a tutor without pressing a button', async () => {
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await screen.findByRole('button', { name: /^Hold Sam/ });
  expect(screen.getByRole('button', { name: 'Previous 7 days' })).toBeDisabled();

  const next = addWeeks(searchStartOf(new Date(), SYDNEY), 1);
  await user.click(screen.getByRole('button', { name: 'Next 7 days' }));
  expect(searchSlotsForFamily).toHaveBeenLastCalledWith(
    expect.objectContaining({ weekStart: next }),
  );
  searchSlotsForFamily.mockResolvedValue(found([]));
  await pick('Tutor', 'Sam');
  expect(searchSlotsForFamily).toHaveBeenLastCalledWith(
    expect.objectContaining({ weekStart: next, tutorProfileId: 'sam' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Search any tutor' }));
  expect(searchSlotsForFamily).toHaveBeenLastCalledWith(
    expect.objectContaining({ tutorProfileId: undefined }),
  );
});

it('clears the times of one learner when another is chosen', async () => {
  const { pick } = await open();
  await pick('Family', 'Rivera');
  await pick('Subject', 'Maths');
  expect(searchSlotsForFamily).not.toHaveBeenCalled();
  await pick('Learner', 'Leo');
  await screen.findByRole('button', { name: /^Hold Sam/ });

  await pick('Family', 'Chen');
  expect(screen.queryByRole('button', { name: /^Hold Sam/ })).toBeNull();
  expect(screen.getByText('This family has no learners')).toBeTruthy();
});

it('ignores a slow answer to an earlier choice', async () => {
  let answerFirst!: (value: unknown) => void;
  searchSlotsForFamily
    .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
    .mockResolvedValueOnce(found([slot('Priya')]));
  const { pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await pick('Subject', 'English');
  await screen.findByRole('button', { name: /^Hold Priya/ });
  answerFirst(found([slot('Sam')]));
  await Promise.resolve();
  expect(screen.queryByRole('button', { name: /^Hold Sam/ })).toBeNull();
});

it('adds the tutors beyond the first search', async () => {
  searchSlotsForFamily
    .mockResolvedValueOnce(found([slot('Sam')], 'cursor-1'))
    .mockResolvedValueOnce(found([slot('Priya')]));
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await user.click(await screen.findByRole('button', { name: 'Show more tutors' }));
  expect(await screen.findByRole('button', { name: /^Hold Priya/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Hold Sam/ })).toBeTruthy();
  expect(searchSlotsForFamily).toHaveBeenLastCalledWith(
    expect.objectContaining({ afterTutorProfileId: 'cursor-1' }),
  );
  expect(screen.queryByRole('button', { name: 'Show more tutors' })).toBeNull();
});

it('offers to try again when the search fails', async () => {
  searchSlotsForFamily.mockRejectedValueOnce(new Error('offline'));
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not search for times.',
  );
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: /^Hold Sam/ })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps a held time in reach while staff look elsewhere', async () => {
  holdForFamily.mockResolvedValue({
    holdId: 'hold-1',
    status: 'held',
    expiresAt: '2037-12-08T17:00:00Z',
    paymentOption: 'lesson_credit',
    currency: 'USD',
    lessons: [],
    firstPurchaseOptions: [],
  });
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await user.click(await screen.findByRole('button', { name: /^Hold Sam/ }));
  await screen.findByRole('dialog');
  await user.keyboard('{Escape}');

  await pick('Family', 'Chen');
  await user.click(screen.getByRole('button', { name: 'Finish booking…' }));
  expect(
    within(await screen.findByRole('dialog')).getByText('Time held for the family'),
  ).toBeTruthy();
});

it.each([
  ['grade_required', 'The learner needs a grade first'],
  ['not_offered', 'This subject is not open for booking'],
])('says what to do when the search answers %s', async (status, title) => {
  searchSlotsForFamily.mockResolvedValue({ status });
  const { pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.queryByRole('table')).toBeNull();
});

it('keeps the tutors already listed when more cannot be loaded', async () => {
  searchSlotsForFamily
    .mockResolvedValueOnce(found([slot('Sam')], 'cursor-1'))
    .mockRejectedValueOnce(new Error('offline'));
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await user.click(await screen.findByRole('button', { name: 'Show more tutors' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Hold Sam/ })).toBeInTheDocument();
});

it('searches again in another timezone', async () => {
  const { pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await screen.findByRole('button', { name: /^Hold Sam/ });
  await pick('Times shown in', 'America/New York');
  expect(searchSlotsForFamily).toHaveBeenLastCalledWith(
    expect.objectContaining({
      displayTimezone: 'America/New_York',
      weekStart: searchStartOf(new Date(), 'America/New_York'),
    }),
  );
});

it('records how the guardian agreed to pay after lessons', async () => {
  const held = {
    holdId: 'hold-1',
    status: 'held',
    expiresAt: '2037-12-08T17:00:00Z',
    paymentOption: 'pay_after',
    payAfterTerms: { version: 'v3' },
    currency: 'USD',
    lessons: [],
    firstPurchaseOptions: [],
  };
  holdForFamily.mockResolvedValue(held);
  confirmPayAfterForFamily.mockResolvedValue({ ...held, status: 'confirmed' });
  const { user, pick } = await open();
  await pick('Family', 'Hines');
  await pick('Subject', 'Maths');
  await user.click(await screen.findByRole('button', { name: /^Hold Sam/ }));
  const dialog = within(await screen.findByRole('dialog'));
  await user.selectOptions(dialog.getByLabelText(/Paying guardian/), 'ana');
  await user.type(dialog.getByLabelText(/How and when they agreed/), ' By phone today ');
  await user.click(dialog.getByRole('button', { name: 'Confirm booking' }));
  expect(await dialog.findByText('Booked')).toBeInTheDocument();
  expect(confirmPayAfterForFamily).toHaveBeenCalledExactlyOnceWith('hold-1', {
    termsVersion: 'v3',
    payingGuardianAccountId: 'ana',
    consentNote: 'By phone today',
  });
});

it('takes typed ids, searching only on request, when names cannot be loaded', async () => {
  const user = userEvent.setup();
  render(
    <StaffBookingPanel
      ops={
        {
          lookups: async () => {
            throw new Error('forbidden');
          },
          searchSlotsForFamily,
        } as unknown as BillingOperationsApi
      }
    />,
  );
  const search = await screen.findByRole('button', { name: 'Find times' });
  await user.type(screen.getByLabelText(/Family/), 'family-1');
  await user.type(screen.getByLabelText(/Learner/), 'learner-1');
  await user.type(screen.getByLabelText(/Subject/), ' maths ');
  expect(searchSlotsForFamily).not.toHaveBeenCalled();
  await user.click(search);
  expect(searchSlotsForFamily).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      learnerProfileId: 'learner-1',
      subjectId: 'maths',
      tutorProfileId: undefined,
    }),
  );
  await screen.findByRole('button', { name: /^Hold Sam/ });
  await user.click(screen.getByRole('button', { name: 'Next 7 days' }));
  expect(searchSlotsForFamily).toHaveBeenCalledTimes(2);
});
