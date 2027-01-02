import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { ExtraLessonOptionsVM } from '@iconicedu/shared-types';

import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';
import { ExtraLessonDialog, extraLessonBookedText } from './extra-lesson-dialog';

const classroom = {
  enrollmentId: 'enrollment-1',
  classroomTitle: 'Algebra',
  learnerName: 'Ada',
};
const options: ExtraLessonOptionsVM = {
  unavailable: null,
  durationMinutes: 60,
  currency: 'USD',
  paymentOption: 'lesson_credit',
  options: [
    { startAt: '2030-01-07T15:00:00.000Z', endAt: '2030-01-07T16:00:00.000Z' },
    { startAt: '2030-01-08T15:00:00.000Z', endAt: '2030-01-08T16:00:00.000Z' },
  ],
  monthlyOffer: { label: 'Monthly saving', basisPoints: 500, minCount: 5, expected: 4 },
};

function api(overrides: Record<string, unknown> = {}) {
  return {
    extraLessonOptions: vi.fn().mockResolvedValue(options),
    bookExtraLesson: vi.fn().mockResolvedValue({
      extraLessonId: 'extra-1',
      startAt: options.options[0]!.startAt,
      endAt: options.options[0]!.endAt,
      paymentOption: 'lesson_credit',
      reservedMinor: 4500,
      toPayMinor: 0,
      currency: 'USD',
    }),
    ...overrides,
  } as never;
}

it('shows free times and what the lesson does for the monthly saving, then books one', async () => {
  const client = api();
  const onBooked = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ExtraLessonDialog
      api={client}
      familyId="family-1"
      classroom={classroom}
      onOpenChange={onOpenChange}
      onBooked={onBooked}
    />,
  );
  expect(
    await screen.findByText(
      'This lesson reaches 5 this month, so 5% of the month comes back as credit (Monthly saving).',
    ),
  ).toBeInTheDocument();
  const book = screen.getByRole('button', { name: 'Book this time' });
  expect(book).toBeDisabled();
  await userEvent.click(
    screen.getByRole('button', { name: formatLessonMoment(options.options[0]!.startAt) }),
  );
  await userEvent.click(book);
  expect(
    (client as { bookExtraLesson: ReturnType<typeof vi.fn> }).bookExtraLesson,
  ).toHaveBeenCalledWith('family-1', 'enrollment-1', {
    startAt: options.options[0]!.startAt,
    operationKey: expect.any(String),
  });
  expect(onBooked).toHaveBeenCalledWith(
    'Extra lesson booked. $45.00 of your credit is set aside for it.',
  );
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('explains when no lesson can be booked', async () => {
  render(
    <ExtraLessonDialog
      api={api({
        extraLessonOptions: vi
          .fn()
          .mockResolvedValue({ ...options, unavailable: 'no_tutor_hours', options: [] }),
      })}
      familyId="family-1"
      classroom={classroom}
      onOpenChange={vi.fn()}
      onBooked={vi.fn()}
    />,
  );
  expect(
    await screen.findByText('The tutor has no open hours to book right now.'),
  ).toBeInTheDocument();
});

it('tells the family how the lesson is paid', () => {
  const base = {
    extraLessonId: 'x',
    startAt: '',
    endAt: '',
    currency: 'USD',
    reservedMinor: 0,
    toPayMinor: 0,
  };
  expect(extraLessonBookedText({ ...base, paymentOption: 'pay_after' })).toBe(
    'Extra lesson booked. It is billed with this month’s lessons.',
  );
  expect(
    extraLessonBookedText({ ...base, paymentOption: 'lesson_credit', toPayMinor: 4500 }),
  ).toBe(
    'Extra lesson booked. Your credit doesn’t cover it yet, so we’ll ask you to add $45.00 before the lesson.',
  );
});
