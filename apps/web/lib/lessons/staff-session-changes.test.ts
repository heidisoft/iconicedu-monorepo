import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelClassScheduleSessionAction } from '@iconicedu/web/app/actions/cancel-class-schedule-session';
import { splitClassScheduleSessionAction } from '@iconicedu/web/app/actions/split-class-schedule-session';
import { updateClassScheduleSessionAction } from '@iconicedu/web/app/actions/update-class-schedule-session';
import { cancelStaffSession, editStaffSession } from './staff-session-changes';

vi.mock('@iconicedu/web/app/actions/cancel-class-schedule-session', () => ({
  cancelClassScheduleSessionAction: vi.fn(),
}));
vi.mock('@iconicedu/web/app/actions/split-class-schedule-session', () => ({
  splitClassScheduleSessionAction: vi.fn(),
}));
vi.mock('@iconicedu/web/app/actions/update-class-schedule-session', () => ({
  updateClassScheduleSessionAction: vi.fn(),
}));

const target = {
  orgSlug: 'iconic',
  scheduleId: 'schedule-1',
  occurrenceKey: '2030-04-03T09:00:00.000Z',
};
const timing = {
  date: '2030-04-04',
  startTime: '09:00',
  endTime: '10:00',
  timezone: 'UTC',
};
const cancelAction = vi.mocked(cancelClassScheduleSessionAction);
const splitAction = vi.mocked(splitClassScheduleSessionAction);
const updateAction = vi.mocked(updateClassScheduleSessionAction);
const confirm = {
  requiresConfirmation: true as const,
  futureOverrideCount: 1,
  futureExceptionCount: 0,
};

beforeEach(() => vi.clearAllMocks());

describe('editStaffSession', () => {
  it('moves one session and returns it for the calendar to show', async () => {
    updateAction.mockResolvedValue({ scheduleId: 'schedule-1' } as never);
    const saved = await editStaffSession(target, { ...timing, scope: 'occurrence' });
    expect(updateAction).toHaveBeenCalledWith({
      ...target,
      ...timing,
      scope: 'occurrence',
    });
    expect(saved.result).toEqual({ scheduleId: 'schedule-1' });
  });

  it('splits the series for this and following, and updates it for all', async () => {
    splitAction.mockResolvedValue({ oldScheduleId: 'a', newScheduleId: 'b' });
    updateAction.mockResolvedValue({ scheduleId: 'schedule-1' } as never);
    const split = await editStaffSession(target, {
      ...timing,
      scope: 'thisAndFollowing',
    });
    expect(splitAction).toHaveBeenCalledWith({ ...target, ...timing });
    expect(updateAction).not.toHaveBeenCalled();
    const all = await editStaffSession(target, { ...timing, scope: 'all' });
    expect(updateAction).toHaveBeenCalledWith(expect.objectContaining({ scope: 'all' }));
    // Neither has one session to show; the page refreshes.
    expect(split).not.toHaveProperty('result');
    expect(all).not.toHaveProperty('result');
  });

  it('passes on that one-off changes would be dropped', async () => {
    splitAction.mockResolvedValue(confirm);
    updateAction.mockResolvedValue(confirm);
    for (const scope of ['thisAndFollowing', 'all'] as const)
      await expect(editStaffSession(target, { ...timing, scope })).resolves.toEqual({
        confirm,
      });
  });
});

describe('cancelStaffSession', () => {
  it('returns a single cancelled session, but nothing to show for a series', async () => {
    cancelAction.mockResolvedValue({ mode: 'recurring' } as never);
    const one = await cancelStaffSession(target, { reason: '' }, vi.fn());
    expect(one).toMatchObject({ message: 'Session cancelled.', result: {} });
    for (const scope of ['thisAndFollowing', 'all'] as const) {
      const series = await cancelStaffSession(target, { reason: '', scope }, vi.fn());
      expect(cancelAction).toHaveBeenLastCalledWith(expect.objectContaining({ scope }));
      expect(series).not.toHaveProperty('result');
    }
  });
});
