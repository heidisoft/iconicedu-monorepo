import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingOperationsApi } from '@iconicedu/web/lib/billing/billing-operations.api';
import { LessonChangesPanel } from './lesson-changes-panel';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

function fakeOps(overrides: Partial<Record<keyof BillingOperationsApi, unknown>> = {}) {
  return new Proxy(overrides, {
    get: (target, key: string) => {
      if (!(key in target)) target[key as keyof BillingOperationsApi] = vi.fn();
      return target[key as keyof BillingOperationsApi];
    },
  }) as unknown as BillingOperationsApi & Record<string, ReturnType<typeof vi.fn>>;
}

const preview = {
  enrollmentId: 'enrollment-a',
  classroomTitle: 'Algebra',
  currency: 'USD',
  kind: 'withdrawal',
  effectiveFrom: '2027-02-01',
  lessons: [
    {
      occurrenceKey: '2027-02-02T17:00:00.000Z',
      startAt: '2027-02-02T17:00:00.000Z',
      newStartAt: null,
      currentPriceMinor: null,
      newPriceMinor: null,
      reservedMinor: 4500,
    },
  ],
  releasedCreditMinor: 4500,
  refundableCreditMinor: 9000,
  slotReleasedOn: '2027-02-01',
  conflicts: [],
  refusal: null,
  history: [],
};

beforeEach(() => vi.clearAllMocks());

it('cancels a lesson for the tutor and says the family is not charged', async () => {
  const ops = fakeOps({
    cancelLesson: vi.fn().mockResolvedValue({
      cancellation: 'tutor',
      billable: false,
    }),
  });
  const user = userEvent.setup();
  render(<LessonChangesPanel ops={ops} />);
  const form = screen.getByRole('form', { name: 'Change one lesson' });
  await user.type(within(form).getByLabelText('Enrollment ID'), 'enrollment-a');
  await user.type(
    within(form).getByLabelText('Lesson start (as booked, your time)'),
    '2027-01-05T17:00',
  );
  await user.selectOptions(within(form).getByLabelText('What happened'), 'cancel_tutor');
  await user.type(within(form).getByLabelText('Reason'), 'Tutor is ill');
  await user.click(within(form).getByRole('button', { name: 'Record lesson change' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Lesson cancelled by the tutor. It is not charged; any reserved credit is back with the family.',
  );
  expect(ops.cancelLesson).toHaveBeenCalledWith('enrollment-a', {
    occurrenceKey: new Date('2027-01-05T17:00').toISOString(),
    cancelledBy: 'tutor',
    reason: 'Tutor is ill',
    operationKey: expect.stringMatching(/^cancel:/),
  });
});

it('previews a withdrawal with released credit and slot date, then applies it with a refund', async () => {
  const ops = fakeOps({
    previewEnrollmentChange: vi.fn().mockResolvedValue(preview),
    applyEnrollmentChange: vi
      .fn()
      .mockResolvedValue({ changeId: 'change-a', preview, refundRequestId: 'refund-a' }),
  });
  const user = userEvent.setup();
  render(<LessonChangesPanel ops={ops} />);
  const form = screen.getByRole('form', { name: 'Change the classroom from a date' });
  await user.type(within(form).getByLabelText('Enrollment ID'), 'enrollment-a');
  await user.selectOptions(within(form).getByLabelText('Change'), 'withdrawal');
  await user.type(within(form).getByLabelText('From'), '2027-02-01');
  await user.selectOptions(within(form).getByLabelText('Unused credit'), 'refund');
  await user.click(within(form).getByRole('button', { name: 'Preview change' }));

  expect(ops.previewEnrollmentChange).toHaveBeenCalledWith('enrollment-a', {
    kind: 'withdrawal',
    effectiveFrom: '2027-02-01',
    creditChoice: 'refund',
  });
  expect(
    await screen.findByText(/goes back to the family’s available credit/),
  ).toBeVisible();
  expect(screen.getByText(/Refundable unused credit: \$90\.00/)).toBeVisible();
  expect(
    screen.getByText('The weekly slot is free for other families from 2027-02-01.'),
  ).toBeVisible();

  await user.type(screen.getByLabelText('Reason for the change'), 'Family moving away');
  await user.click(screen.getByRole('button', { name: 'Confirm change' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Withdraw from the class applied from 2027-02-01. The family has been told. A refund of unused credit has started.',
  );
  expect(ops.applyEnrollmentChange).toHaveBeenCalledWith('enrollment-a', {
    kind: 'withdrawal',
    effectiveFrom: '2027-02-01',
    creditChoice: 'refund',
    reason: 'Family moving away',
    operationKey: expect.stringMatching(/^classroom-change:/),
  });
});

it('blocks a change whose new times clash and lists the busy times', async () => {
  const ops = fakeOps({
    previewEnrollmentChange: vi.fn().mockResolvedValue({
      ...preview,
      kind: 'tutor',
      slotReleasedOn: null,
      releasedCreditMinor: 0,
      conflicts: [
        { startAt: '2027-02-02T17:00:00.000Z', endAt: '2027-02-02T18:00:00.000Z' },
      ],
      refusal: 'schedule_conflict',
    }),
  });
  const user = userEvent.setup();
  render(<LessonChangesPanel ops={ops} />);
  const form = screen.getByRole('form', { name: 'Change the classroom from a date' });
  await user.type(within(form).getByLabelText('Enrollment ID'), 'enrollment-a');
  await user.type(within(form).getByLabelText('From'), '2027-02-01');
  await user.type(within(form).getByLabelText('New tutor profile ID'), 'tutor-b');
  await user.click(within(form).getByRole('button', { name: 'Preview change' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The tutor or learner is busy at some of the new times.',
  );
  expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull();
});
