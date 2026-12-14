import { findOccurrenceByKey, type ScheduledOccurrence } from './lesson-charge.reader';

const KEY = new Date('2026-12-20T17:00:00.000Z');
const DAY_MS = 86_400_000;

/** Lists by the time a lesson now starts, as the calendar does. */
function calendar(...lessons: ScheduledOccurrence[]) {
  return jest.fn(async (_org: string, _schedules: string[], from: Date, to: Date) =>
    lessons.filter((lesson) => lesson.startAt >= from && lesson.startAt <= to),
  );
}

function lesson(occurrenceKey: Date, movedDays = 0): ScheduledOccurrence {
  const startAt = new Date(occurrenceKey.getTime() + movedDays * DAY_MS);
  return {
    scheduleId: 'schedule',
    occurrenceKey,
    startAt,
    endAt: new Date(startAt.getTime() + 3_600_000),
  };
}

describe('findOccurrenceByKey', () => {
  it.each([0, 1, -7, 9, -14, 14, 60])(
    'finds a lesson moved by %d days',
    async (movedDays) => {
      const moved = lesson(KEY, movedDays);
      const other = lesson(new Date(KEY.getTime() + 7 * DAY_MS));
      await expect(
        findOccurrenceByKey(calendar(other, moved), 'org', ['schedule'], KEY),
      ).resolves.toEqual(moved);
    },
  );

  it('reads the calendar once when the lesson is near its original time', async () => {
    const list = calendar(lesson(KEY));
    await findOccurrenceByKey(list, 'org', ['schedule'], KEY);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('returns null for a lesson that is off the calendar', async () => {
    const other = lesson(new Date(KEY.getTime() + 7 * DAY_MS));
    await expect(
      findOccurrenceByKey(calendar(other), 'org', ['schedule'], KEY),
    ).resolves.toBeNull();
  });
});
