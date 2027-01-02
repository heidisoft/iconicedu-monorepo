import { describe, expect, it } from 'vitest';
import type { LearningSpaceSchedulePayload } from '@iconicedu/shared-types';

import { buildScheduleWrite } from '@iconicedu/web/lib/admin/learning-space-update';

const weekly: LearningSpaceSchedulePayload = {
  startDate: '2026-03-10T14:00:00.000Z',
  startTime: '14:00',
  endTime: '15:00',
  timezone: 'UTC',
  rule: {
    frequency: 'weekly',
    byWeekday: ['TU'],
    weekdayTimes: [{ day: 'TU', time: '14:00' }],
  },
  exceptions: [],
  overrides: [],
};

const oneOff: LearningSpaceSchedulePayload = {
  startDate: '2026-03-12T09:00:00.000Z',
  startTime: '09:00',
  endTime: '10:00',
  timezone: 'UTC',
  rule: null,
  exceptions: [],
  overrides: [],
};

describe('buildScheduleWrite', () => {
  it('attaches the matched previous schedule id and lists removals', () => {
    const write = buildScheduleWrite([weekly, oneOff], {
      previousIdByNextIndex: ['schedule-existing', null],
      removedScheduleIds: ['schedule-gone'],
    });
    expect(write.rows).toEqual([
      expect.objectContaining({
        id: 'schedule-existing',
        recurrence: expect.objectContaining({ frequency: 'weekly' }),
      }),
      expect.objectContaining({ id: null, recurrence: null }),
    ]);
    expect(write.removedScheduleIds).toEqual(['schedule-gone']);
  });

  it('sends every schedule as new with no removals when there is no plan', () => {
    const write = buildScheduleWrite([oneOff]);
    expect(write).toEqual({
      rows: [expect.objectContaining({ id: null, timezone: 'UTC' })],
      removedScheduleIds: [],
    });
  });
});
