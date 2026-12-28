// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LESSON_CHANGE_COPY, type StaffSessionBookingVM } from '@iconicedu/shared-types';

import {
  CancelSessionDialog,
  EditSessionDialog,
  type EditableSession,
} from './session-dialogs';

// The real list has 400+ entries, which is slow to render in jsdom.
vi.mock('@iconicedu/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/utils')>()),
  getTimezoneOptions: () => [{ name: 'UTC', countryCode: null, label: 'UTC' }],
}));

// Wednesdays, 9:00 to 10:00.
const weekly: EditableSession = {
  id: 'schedule-1',
  startAt: '2030-04-03T09:00:00.000Z',
  endAt: '2030-04-03T10:00:00.000Z',
  timezone: 'UTC',
  recurring: true,
  simpleWeekly: true,
};

const booked: StaffSessionBookingVM = {
  enrollmentId: 'enrollment-1',
  canCancel: true,
  familyCancellation: { billable: true, coveredByAllowance: false },
};

function open(booking?: StaffSessionBookingVM | null | Error, session?: EditableSession) {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  const onOpenChange = vi.fn();
  render(
    <CancelSessionDialog
      open
      session={session}
      onOpenChange={onOpenChange}
      loadBooking={
        booking === undefined
          ? undefined
          : () =>
              booking instanceof Error
                ? Promise.reject(booking)
                : Promise.resolve(booking)
      }
      onConfirm={onConfirm}
    />,
  );
  return { onConfirm, onOpenChange };
}
const confirmButton = () => screen.getByRole('button', { name: 'Confirm cancel' });

describe('CancelSessionDialog', () => {
  it('cancels an unbooked session with an optional reason', async () => {
    const { onConfirm, onOpenChange } = open(null);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(screen.queryByRole('radiogroup')).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onConfirm).toHaveBeenCalledWith({ reason: '' });
  });

  it('asks who cancelled a booked lesson, says what it means, and needs a reason', async () => {
    const { onConfirm } = open(booked);
    const family = await screen.findByRole('radio', { name: 'The family cancelled' });
    expect(confirmButton()).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: 'The tutor cancelled' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      LESSON_CHANGE_COPY.staffTutorCancelled,
    );
    fireEvent.click(family);
    expect(screen.getByRole('status')).toHaveTextContent('still charged');
    expect(confirmButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Away' } });
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith({
        reason: 'Away',
        booking: {
          enrollmentId: 'enrollment-1',
          cancelledBy: 'family',
          operationKey: expect.any(String),
          expectedBillable: true,
        },
      }),
    );
  });

  it('cancels a group lesson for every student, without asking who (ADR-042)', async () => {
    const { onConfirm } = open({ ...booked, group: true, familyCancellation: null });
    expect(await screen.findByRole('status')).toHaveTextContent(
      LESSON_CHANGE_COPY.staffGroupCancelled,
    );
    expect(screen.queryByRole('radiogroup')).toBeNull();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Snow day' } });
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(onConfirm).toHaveBeenCalledWith({
        reason: 'Snow day',
        booking: expect.objectContaining({ cancelledBy: 'tutor' }),
      }),
    );
  });

  it('keeps the same operation key when a cancellation is tried again', async () => {
    const { onConfirm, onOpenChange } = open(booked);
    onConfirm.mockRejectedValueOnce(new Error('Network'));
    fireEvent.click(await screen.findByRole('radio', { name: 'The tutor cancelled' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Ill' } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    const [first, second] = onConfirm.mock.calls.map(([input]) => input.booking);
    expect(second.operationKey).toBe(first.operationKey);
    expect(second.expectedBillable).toBeUndefined();
  });

  it('explains itself to staff who may not cancel booked lessons', async () => {
    open({ ...booked, canCancel: false, familyCancellation: null });
    expect(
      await screen.findByText(LESSON_CHANGE_COPY.staffCannotCancel),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm cancel' })).toBeNull();
  });

  it('does not cancel a session it could not check', async () => {
    open(new Error('Network'));
    expect(await screen.findByText(/Could not check this session/)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it.each([
    ['This and following events', 'thisAndFollowing', /every later one/],
    ['All events', 'all', /still to come/],
  ])('cancels an unbooked series: %s', async (label, scope, explains) => {
    const { onConfirm } = open(null, weekly);
    fireEvent.click(await screen.findByRole('radio', { name: label }));
    expect(screen.getByText(explains)).toBeInTheDocument();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith({ reason: '', scope }));
  });

  it('cancels only the one session of a booked class', async () => {
    open(booked, weekly);
    await screen.findByRole('radio', { name: 'The tutor cancelled' });
    expect(screen.queryByRole('radio', { name: 'All events' })).toBeNull();
  });

  it.each([
    ['a single session', { recurring: false }],
    ['a class on several days', { simpleWeekly: false }],
    ['a session that has started', { startAt: '2020-04-01T09:00:00.000Z' }],
  ])('offers no series choice for %s', async (_name, extra) => {
    open(null, { ...weekly, ...extra });
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    expect(screen.queryByRole('radio')).toBeNull();
  });
});

describe('EditSessionDialog', () => {
  function edit(
    extra: Partial<EditableSession> = {},
    {
      booking,
      outcome,
    }: { booking?: StaffSessionBookingVM | null; outcome?: unknown } = {},
  ) {
    const onSave = vi.fn().mockResolvedValue(undefined);
    if (outcome) onSave.mockResolvedValueOnce(outcome);
    const onOpenChange = vi.fn();
    render(
      <EditSessionDialog
        session={{ ...weekly, ...extra }}
        open
        onOpenChange={onOpenChange}
        loadBooking={booking === undefined ? undefined : () => Promise.resolve(booking)}
        onSave={onSave}
      />,
    );
    return { onSave, onOpenChange };
  }
  const save = () => screen.getByRole('button', { name: 'Save changes' });
  const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it.each([
    ['This event', 'occurrence'],
    ['This and following events', 'thisAndFollowing'],
    ['All events', 'all'],
  ])('saves the new time for %s', async (label, scope) => {
    const { onSave, onOpenChange } = edit();
    pick(label);
    type('Start time', '11:30');
    fireEvent.click(save());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onSave).toHaveBeenCalledWith({
      date: '2030-04-03',
      startTime: '11:30',
      // The session keeps its length.
      endTime: '12:30',
      timezone: 'UTC',
      reason: '',
      scope,
      confirmDropFutureOverrides: false,
    });
  });

  it('has nothing to save until the day or time changes', () => {
    edit();
    expect(save()).toBeDisabled();
    type('Reason (optional)', 'Just a note');
    expect(save()).toBeDisabled();
    type('Date', '2030-04-04');
    expect(save()).toBeEnabled();
    type('Date', '2030-04-03');
    expect(save()).toBeDisabled();
  });

  it('starts a series edit from the series’ own day, not a one-off move', () => {
    // This Wednesday's session was moved to Friday afternoon.
    edit({
      startAt: '2030-04-05T15:00:00.000Z',
      endAt: '2030-04-05T16:00:00.000Z',
      originalStartAt: weekly.startAt,
      originalEndAt: weekly.endAt,
    });
    expect(screen.getByLabelText('Date')).toHaveValue('2030-04-05');
    pick('All events');
    expect(screen.getByLabelText(/New day/)).toHaveValue('2030-04-03');
    expect(screen.getByLabelText('Start time')).toHaveValue('09:00');
    expect(screen.getByText('Moves to Wednesdays.')).toBeInTheDocument();
    pick('This event');
    expect(screen.getByLabelText('Date')).toHaveValue('2030-04-05');
  });

  it('keeps what was typed when the choice changes', () => {
    edit();
    type('Date', '2030-04-04');
    pick('This and following events');
    expect(screen.getByLabelText(/New day/)).toHaveValue('2030-04-04');
    expect(screen.getByText('Moves to Thursdays.')).toBeInTheDocument();
  });

  it('refuses an end before the start', () => {
    edit();
    type('End time', '08:00');
    expect(screen.getByText('End time must be after start time.')).toBeInTheDocument();
    expect(save()).toBeDisabled();
    // A new start repairs the range instead of writing an impossible time.
    type('Start time', '00:30');
    expect(screen.getByLabelText('End time')).toHaveValue('01:30');
  });

  it('asks before dropping later one-off changes, and can go back', async () => {
    const { onSave, onOpenChange } = edit(
      {},
      {
        outcome: {
          requiresConfirmation: true,
          futureOverrideCount: 1,
          futureExceptionCount: 2,
        },
      },
    );
    pick('All events');
    type(/New day/, '2030-04-04');
    fireEvent.click(save());
    expect(
      await screen.findByText(/1 upcoming one-off change and 2 upcoming cancellations/),
    ).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(save());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  });

  it('confirms and saves with the one-off changes dropped', async () => {
    const { onSave } = edit(
      {},
      {
        outcome: {
          requiresConfirmation: true,
          futureOverrideCount: 1,
          futureExceptionCount: 0,
        },
      },
    );
    pick('This and following events');
    type(/New day/, '2030-04-04');
    fireEvent.click(save());
    fireEvent.click(await screen.findByRole('button', { name: 'Drop overrides & save' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scope: 'thisAndFollowing',
          confirmDropFutureOverrides: true,
        }),
      ),
    );
  });

  it('stays open when saving fails', async () => {
    const { onSave, onOpenChange } = edit();
    onSave.mockReset().mockRejectedValue(new Error('Network'));
    type('Date', '2030-04-04');
    fireEvent.click(save());
    await waitFor(() => expect(save()).toBeEnabled());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('sends a booked class to Billing for its weekly time, and still moves one lesson', async () => {
    const { onSave } = edit({}, { booking: booked });
    expect(
      await screen.findByText(LESSON_CHANGE_COPY.staffBookedSeries),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    type('Date', '2030-04-04');
    fireEvent.click(save());
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'occurrence' }),
      ),
    );
  });

  it('offers the choice once an unbooked class has been checked', async () => {
    edit({}, { booking: null });
    expect(screen.getByRole('radio', { name: 'All events' })).toBeDisabled();
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'All events' })).toBeEnabled(),
    );
  });

  it('points a class on several days to the full schedule', () => {
    edit({ simpleWeekly: false });
    expect(screen.getByText(/edit the full schedule/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
