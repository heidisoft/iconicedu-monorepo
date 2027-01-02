import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { OFFER_COPY, type ExtraLessonOptionsVM } from '@iconicedu/shared-types';
import { bookExtraLesson, fetchExtraLessonOptions } from '@/lib/api/billing';
import { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { lightColors } from '@/lib/theme';
import { FamilyExtraLesson } from './family-extra-lesson';

jest.mock('@/lib/api/billing', () => ({
  fetchExtraLessonOptions: jest.fn(),
  bookExtraLesson: jest.fn(),
}));

const s = makeBillingStyles(lightColors);
const fetchOptions = fetchExtraLessonOptions as jest.Mock;
const book = bookExtraLesson as jest.Mock;

// Days are shown seven at a time from today, so fixed dates would sometimes be in two weeks.
const lessonIn = (days: number) => {
  const start = Math.floor(Date.now() / 86_400_000 + days) * 86_400_000 + 10 * 3_600_000;
  return {
    startAt: new Date(start).toISOString(),
    endAt: new Date(start + 3_600_000).toISOString(),
  };
};

const OPTIONS: ExtraLessonOptionsVM = {
  unavailable: null,
  durationMinutes: 60,
  currency: 'USD',
  paymentOption: 'lesson_credit',
  options: [lessonIn(2), lessonIn(3)],
  monthlyOffer: { label: 'Monthly saving', basisPoints: 1000, minCount: 6, expected: 5 },
};

function renderSection() {
  const refreshBilling = jest.fn().mockResolvedValue(undefined);
  render(
    <FamilyExtraLesson
      orgId="org-1"
      familyId="family-1"
      enrollmentId="enrollment-1"
      refreshBilling={refreshBilling}
      s={s}
      colors={lightColors}
    />,
  );
  return { refreshBilling };
}

beforeEach(() => {
  fetchOptions.mockReset();
  book.mockReset();
});

describe('FamilyExtraLesson', () => {
  it('books a chosen time and says how it is paid', async () => {
    fetchOptions.mockResolvedValue(OPTIONS);
    book.mockResolvedValue({
      extraLessonId: 'extra-1',
      startAt: OPTIONS.options[1].startAt,
      endAt: OPTIONS.options[1].endAt,
      paymentOption: 'lesson_credit',
      reservedMinor: 4500,
      toPayMinor: 0,
      currency: 'USD',
    });
    const { refreshBilling } = renderSection();

    fireEvent.press(screen.getByText('Book an extra lesson'));
    await screen.findByText(OFFER_COPY.extraLessonMonthly(OPTIONS.monthlyOffer!));
    expect(fetchOptions).toHaveBeenCalledWith('org-1', 'family-1', 'enrollment-1');

    // The options are on consecutive days; choose the second day first.
    fireEvent.press(screen.getAllByRole('button', { name: /, 1 time$/ })[1]);
    const secondTime = new Date(OPTIONS.options[1].startAt).toLocaleTimeString(
      undefined,
      { hour: 'numeric', minute: '2-digit' },
    );
    fireEvent.press(screen.getByText(secondTime));
    fireEvent.press(screen.getByText(/^Book (?!an extra)/));

    await screen.findByText(
      'Extra lesson booked. $45.00 of your credit is set aside for it.',
    );
    expect(book).toHaveBeenCalledWith('org-1', 'family-1', 'enrollment-1', {
      startAt: OPTIONS.options[1].startAt,
      operationKey: expect.stringMatching(/^extra-lesson:/),
    });
    await waitFor(() => expect(refreshBilling).toHaveBeenCalled());
  });

  it('explains why nothing can be booked', async () => {
    fetchOptions.mockResolvedValue({
      ...OPTIONS,
      unavailable: 'no_tutor_hours',
      options: [],
    });
    renderSection();
    fireEvent.press(screen.getByText('Book an extra lesson'));
    await screen.findByText(OFFER_COPY.extraLessonUnavailable.no_tutor_hours);
    expect(screen.queryByText('No open times in the next four weeks.')).toBeNull();
  });

  it('shows the server message when the time was taken', async () => {
    fetchOptions.mockResolvedValue(OPTIONS);
    book.mockRejectedValue(
      new Error('This time is no longer available. Choose another.'),
    );
    renderSection();
    fireEvent.press(screen.getByText('Book an extra lesson'));
    const firstTime = new Date(OPTIONS.options[0].startAt).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    fireEvent.press((await screen.findAllByText(firstTime))[0]);
    fireEvent.press(screen.getByText(/^Book (?!an extra)/));
    await screen.findByText('This time is no longer available. Choose another.');
  });
});
