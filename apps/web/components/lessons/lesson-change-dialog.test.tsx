import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LESSON_CHANGE_COPY, type MyLessonVM } from '@iconicedu/shared-types';

import { LessonActions } from '@iconicedu/web/components/lessons/lesson-actions';
import type { LessonChangeOps } from '@iconicedu/web/components/lessons/lesson-change-dialog';
import { LessonTimeZoneProvider } from '@iconicedu/web/components/lessons/lesson-timezone';
import { formatLessonMoment } from '@iconicedu/web/lib/lessons/lesson-format';

const KEY = '2027-01-10T15:00:00.000Z';

function tutorLesson(overrides: Partial<MyLessonVM> = {}): MyLessonVM {
  return {
    role: 'tutor',
    enrollmentId: 'enrollment-1',
    familyId: 'family-1',
    classroomId: 'room-1',
    classroomTitle: 'Algebra with Sam',
    learnerName: 'Maya',
    tutorName: 'Sam',
    subject: 'Math',
    scheduleId: 'schedule-1',
    occurrenceKey: KEY,
    startAt: KEY,
    endAt: '2027-01-10T16:00:00.000Z',
    moved: false,
    canReschedule: true,
    canCancel: true,
    ...overrides,
  };
}

function ops(overrides: Partial<LessonChangeOps> = {}): LessonChangeOps {
  return {
    previewSkip: vi.fn(),
    confirmSkip: vi.fn(),
    previewMove: vi.fn(),
    rescheduleOptions: vi.fn(),
    confirmReschedule: vi.fn(),
    tutorRescheduleOptions: vi.fn().mockResolvedValue([]),
    tutorRescheduleCheck: vi.fn(),
    tutorCancel: vi.fn().mockResolvedValue({}),
    tutorReschedule: vi.fn().mockResolvedValue({}),
    ...overrides,
  } as LessonChangeOps;
}

describe('LessonActions for the tutor', () => {
  it('cancels only with a reason, never through the family preview', async () => {
    const api = ops();
    const onChanged = vi.fn();
    render(<LessonActions lesson={tutorLesson()} ops={api} onChanged={onChanged} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(LESSON_CHANGE_COPY.tutorCancelTerms),
    ).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Cancel lesson' });
    expect(confirm).toBeDisabled();
    await userEvent.type(
      within(dialog).getByLabelText('Reason for the family'),
      'Unwell',
    );
    await userEvent.click(confirm);
    expect(api.tutorCancel).toHaveBeenCalledWith('enrollment-1', {
      occurrenceKey: KEY,
      reason: 'Unwell',
      operationKey: expect.any(String),
    });
    expect(api.previewSkip).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledWith('Lesson cancelled. The family has been told.');
  });

  it('moves a lesson to a free time with a reason', async () => {
    const startAt = '2027-01-12T15:00:00.000Z';
    const api = ops({
      tutorRescheduleOptions: vi
        .fn()
        .mockResolvedValue([{ startAt, endAt: '2027-01-12T16:00:00.000Z' }]),
    });
    const onChanged = vi.fn();
    render(<LessonActions lesson={tutorLesson()} ops={api} onChanged={onChanged} />);
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(LESSON_CHANGE_COPY.tutorMoveTerms),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: formatLessonMoment(startAt) }),
    );
    await userEvent.type(
      within(dialog).getByLabelText('Reason for the family'),
      'Conference',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm new time' }),
    );
    expect(api.tutorReschedule).toHaveBeenCalledWith('enrollment-1', {
      occurrenceKey: KEY,
      startAt,
      reason: 'Conference',
      operationKey: expect.any(String),
    });
    expect(api.previewMove).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledWith(expect.stringMatching(/^Lesson moved to /));
  });

  async function pickAnotherTime(api: LessonChangeOps) {
    render(
      <LessonTimeZoneProvider timeZone="America/New_York">
        <LessonActions lesson={tutorLesson()} ops={api} onChanged={vi.fn()} />
      </LessonTimeZoneProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Reschedule' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Pick another time' }),
    );
    fireEvent.change(within(dialog).getByLabelText('Date'), {
      target: { value: '2027-01-12' },
    });
    fireEvent.change(within(dialog).getByLabelText('Start time'), {
      target: { value: '21:30' },
    });
    await userEvent.type(
      within(dialog).getByLabelText('Reason for the family'),
      'Conference',
    );
    return dialog;
  }

  it('lets a tutor use a time outside their weekly hours once they are told', async () => {
    const startAt = '2027-01-13T02:30:00.000Z'; // 9:30 PM in New York.
    const api = ops({
      tutorRescheduleCheck: vi.fn().mockResolvedValue({
        startAt,
        endAt: '2027-01-13T03:30:00.000Z',
        refusal: null,
        outsideAvailability: true,
      }),
    });
    const dialog = await pickAnotherTime(api);
    expect(
      await within(dialog).findByText(LESSON_CHANGE_COPY.tutorOutsideHours),
    ).toBeInTheDocument();
    expect(api.tutorRescheduleCheck).toHaveBeenCalledWith('enrollment-1', KEY, startAt);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Confirm new time' }),
    );
    expect(api.tutorReschedule).toHaveBeenCalledWith(
      'enrollment-1',
      expect.objectContaining({ startAt, expectedOutsideAvailability: true }),
    );
  });

  it('says why a picked time can’t be used and keeps it from being confirmed', async () => {
    const api = ops({
      tutorRescheduleCheck: vi.fn().mockResolvedValue({
        startAt: '',
        endAt: '',
        refusal: 'Choose a time within 14 days of the lesson.',
        outsideAvailability: true,
      }),
    });
    const dialog = await pickAnotherTime(api);
    expect(await within(dialog).findByText(/within 14 days/)).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Confirm new time' }),
    ).toBeDisabled();
  });

  it('lets the family pick another time or cancel free after their tutor moved it', async () => {
    const api = ops({
      previewSkip: vi.fn().mockResolvedValue({
        cutoffAt: KEY,
        cancellation: 'family_on_time',
        billable: false,
        coveredByAllowance: false,
        makeUpBy: null,
        estimatedCreditReturnMinor: 0,
        currency: 'USD',
        freeAfterTutorMove: true,
      }),
    });
    render(
      <LessonActions
        lesson={tutorLesson({ role: 'family', moved: true, freeAfterTutorMove: true })}
        ops={api}
        onChanged={vi.fn()}
      />,
    );
    expect(
      screen.getByText(LESSON_CHANGE_COPY.familyTutorMoved(true)),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel free' }));
    expect(
      await screen.findByText(LESSON_CHANGE_COPY.familyFreeAfterMove),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep lesson' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pick another time' }));
    expect(
      await screen.findByRole('dialog', { name: 'Pick another time' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep this time' })).toBeInTheDocument();
  });

  it('offers a family to move the lesson instead of cancelling it, only when it can move', async () => {
    const preview = {
      cutoffAt: KEY,
      cancellation: 'family_on_time',
      billable: false,
      coveredByAllowance: false,
      makeUpBy: null,
      estimatedCreditReturnMinor: 0,
      currency: 'USD',
    };
    const api = ops({
      previewSkip: vi.fn().mockResolvedValue(preview),
      rescheduleOptions: vi.fn().mockResolvedValue([]),
      previewMove: vi.fn().mockResolvedValue({}),
    });
    const { unmount } = render(
      <LessonActions
        lesson={tutorLesson({ role: 'family' })}
        ops={api}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Move instead' }));
    expect(
      await screen.findByRole('dialog', { name: 'Reschedule this lesson' }),
    ).toBeInTheDocument();
    unmount();

    render(
      <LessonActions
        lesson={tutorLesson({ role: 'family', canReschedule: false })}
        ops={api}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      await screen.findByRole('dialog', { name: 'Cancel this lesson?' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Move instead' })).toBeNull();
  });

  it("warns a family when cancelling loses this month's monthly-lessons saving", async () => {
    const api = ops({
      previewSkip: vi.fn().mockResolvedValue({
        cutoffAt: KEY,
        cancellation: 'family_on_time',
        billable: false,
        coveredByAllowance: false,
        makeUpBy: null,
        estimatedCreditReturnMinor: 0,
        currency: 'USD',
        monthlyOffer: {
          label: 'Monthly saving',
          basisPoints: 500,
          minCount: 8,
          expectedAfter: 7,
        },
      }),
      rescheduleOptions: vi.fn().mockResolvedValue([]),
    });
    render(
      <LessonActions
        lesson={tutorLesson({ role: 'family' })}
        ops={api}
        onChanged={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      await screen.findByText(
        'Cancelling leaves 7 of the 8 lessons needed this month for Monthly saving (5% back as credit). Moving the lesson keeps it.',
      ),
    ).toBeInTheDocument();
  });

  it('says when there is no free time, and keeps a moved lesson from moving again', async () => {
    render(
      <LessonActions
        lesson={tutorLesson({ canReschedule: false })}
        ops={ops()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Reschedule' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reschedule' })).toHaveAttribute(
      'title',
      LESSON_CHANGE_COPY.movedOnce,
    );
    render(<LessonActions lesson={tutorLesson()} ops={ops()} onChanged={vi.fn()} />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Reschedule' })[1]!);
    expect(await screen.findByText(LESSON_CHANGE_COPY.tutorNoTimes)).toBeInTheDocument();
  });

  it('shows an error from the API and stays open', async () => {
    const api = ops({
      tutorCancel: vi
        .fn()
        .mockRejectedValue(new Error('This lesson has already started')),
    });
    render(<LessonActions lesson={tutorLesson()} ops={api} onChanged={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Reason for the family'),
      'Unwell',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel lesson' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This lesson has already started',
    );
  });
});

describe('LessonActions for the family', () => {
  const START = '2027-01-11T16:00:00.000Z';
  const options = [{ startAt: START, endAt: '2027-01-11T17:00:00.000Z' }];
  const skip = {
    billable: false,
    coveredByAllowance: false,
    makeUpBy: null,
    estimatedCreditReturnMinor: 4000,
    currency: 'USD',
  };
  async function open(button: string, api: LessonChangeOps, onChanged = vi.fn()) {
    render(
      <LessonActions
        lesson={tutorLesson({ role: 'family' })}
        ops={api}
        onChanged={onChanged}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: button }));
    return within(await screen.findByRole('dialog'));
  }

  it('cancels with an optional reason, after saying who sees it (ADR-041)', async () => {
    const api = ops({
      previewSkip: vi.fn().mockResolvedValue(skip),
      confirmSkip: vi.fn().mockResolvedValue({ billingStatus: 'settled' }),
    });
    const dialog = await open('Cancel', api);
    const reason = await dialog.findByLabelText('Reason (optional)');
    expect(reason).toHaveAccessibleDescription(LESSON_CHANGE_COPY.familyReasonNote);
    await userEvent.type(reason, '  Family trip ');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel lesson' }));
    expect(api.confirmSkip).toHaveBeenCalledWith('family-1', 'enrollment-1', {
      occurrenceKey: KEY,
      operationKey: expect.any(String),
      expectedBillable: false,
      expectedUsesAllowance: false,
      reason: 'Family trip',
    });
  });

  it.each([true, false])(
    'cancels without a reason, showing the consequence first (billable: %s)',
    async (billable) => {
      const api = ops({
        previewSkip: vi.fn().mockResolvedValue({ ...skip, billable }),
        confirmSkip: vi.fn().mockResolvedValue({
          billingStatus: 'settled',
          creditReturnedMinor: billable ? 0 : 4500,
        }),
      });
      const onChanged = vi.fn();
      const dialog = await open('Cancel', api, onChanged);
      expect(
        await dialog.findByText(
          billable
            ? 'This lesson will still be charged.'
            : 'Estimated credit returned: $40.00.',
        ),
      ).toBeInTheDocument();
      expect(api.confirmSkip).not.toHaveBeenCalled();
      await userEvent.click(dialog.getByRole('button', { name: 'Cancel lesson' }));
      const [, , input] = vi.mocked(api.confirmSkip).mock.calls[0]!;
      expect(input).toMatchObject({ occurrenceKey: KEY, expectedBillable: billable });
      expect(input).not.toHaveProperty('reason');
      expect(onChanged).toHaveBeenCalledWith(
        billable ? 'Lesson cancelled.' : '$45.00 returned to your credit.',
      );
    },
  );

  it('says a forgiven late cancel is free (#370)', async () => {
    const api = ops({
      previewSkip: vi.fn().mockResolvedValue({
        ...skip,
        coveredByAllowance: true,
        makeUpBy: '2027-01-24',
      }),
      confirmSkip: vi.fn().mockResolvedValue({ billingStatus: 'not_billable' }),
    });
    const dialog = await open('Cancel', api);
    expect(
      await dialog.findByText(/this one is on us.*make-up time until Jan 24/),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel lesson' }));
    expect(api.confirmSkip).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.objectContaining({ expectedUsesAllowance: true }),
    );
  });

  it.each([
    [{ allowed: true, usesAllowance: false }, null],
    [{ allowed: true, usesAllowance: true }, /uses one of this month’s free/],
  ])('moves only once a time is confirmed: %j', async (preview, note) => {
    const api = ops({
      rescheduleOptions: vi.fn().mockResolvedValue(options),
      previewMove: vi.fn().mockResolvedValue({ ...preview, cutoffAt: KEY }),
      confirmReschedule: vi.fn().mockResolvedValue({}),
    });
    const onChanged = vi.fn();
    const dialog = await open('Reschedule', api, onChanged);
    const time = await dialog.findByRole('button', { name: formatLessonMoment(START) });
    if (note) expect(dialog.getByText(note)).toBeInTheDocument();
    await userEvent.click(time);
    expect(api.confirmReschedule).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: 'Confirm new time' }));
    expect(api.confirmReschedule).toHaveBeenCalledWith(
      'family-1',
      'enrollment-1',
      expect.objectContaining({
        occurrenceKey: KEY,
        startAt: START,
        expectedUsesAllowance: preview.usesAllowance,
      }),
    );
    expect(onChanged).toHaveBeenCalledWith('Lesson rescheduled.');
  });

  it('offers no time when it is too late to move (ADR-020)', async () => {
    const api = ops({
      rescheduleOptions: vi.fn().mockResolvedValue(options),
      previewMove: vi
        .fn()
        .mockResolvedValue({ allowed: false, usesAllowance: false, cutoffAt: KEY }),
    });
    const dialog = await open('Reschedule', api);
    expect(await dialog.findByText(/too late to move this lesson/)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: formatLessonMoment(START) })).toBeNull();
    expect(dialog.getByRole('button', { name: 'Confirm new time' })).toBeDisabled();
  });
});
