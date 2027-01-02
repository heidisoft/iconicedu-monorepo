import type { MyLessonVM } from '@iconicedu/shared-types';
import { findLesson, lessonRefOf, lessonRefOfSchedule } from './lesson-ref';

const lesson = (scheduleId: string, occurrenceKey: string) =>
  ({ scheduleId, occurrenceKey }) as MyLessonVM;

const occurrence = (id: string, startAt: string, originalStartAt?: string) =>
  ({
    ids: { id },
    startAt,
    uiState: originalStartAt ? { originalStartAt } : null,
  }) as never;

it('names an occurrence by its original start, however it is written', () => {
  const expected = lessonRefOf(lesson('s1', '2027-01-05T17:00:00.000Z'));
  expect(lessonRefOfSchedule(occurrence('s1', '2027-01-05T17:00:00+00:00'))).toBe(
    expected,
  );
  expect(
    lessonRefOfSchedule(
      occurrence('s1__2027-01-05T17:00:00.000Z', '2027-01-05T17:00:00.000Z'),
    ),
  ).toBe(expected);
  // Moved: still found by where it began.
  expect(
    lessonRefOfSchedule(
      occurrence('s1', '2027-01-07T20:00:00.000Z', '2027-01-05T17:00:00.000Z'),
    ),
  ).toBe(expected);
});

it('finds the lesson an hour away after a clock change, never another day’s', () => {
  const lessons = [
    lesson('s1', '2027-03-14T16:00:00.000Z'),
    lesson('s1', '2027-03-21T16:00:00.000Z'),
    lesson('s2', '2027-03-14T17:00:00.000Z'),
  ];
  const ref = (id: string, iso: string) => `${id}|${Date.parse(iso)}`;
  expect(findLesson(lessons, ref('s1', '2027-03-14T17:00:00Z'))).toBe(lessons[0]);
  expect(findLesson(lessons, ref('s1', '2027-03-15T17:00:00Z'))).toBeUndefined();
  expect(findLesson(lessons, null)).toBeUndefined();
});
