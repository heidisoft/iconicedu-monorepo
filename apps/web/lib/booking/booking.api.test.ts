import { describe, expect, it, vi } from 'vitest';
import {
  addWeeks,
  bookingApi,
  lessonDateLabel,
  searchStartOf,
  weekDateLabel,
  weeklyLabel,
} from './booking.api';

describe('booking dates', () => {
  it('labels each of the 7 days, across a month and a year', () => {
    expect(weekDateLabel('2037-12-07', 0)).toBe('Dec 7');
    expect(weekDateLabel('2037-11-28', 6)).toBe('Dec 4');
    expect(weekDateLabel('2037-12-28', 6)).toBe('Jan 3');
  });

  it('moves by whole weeks, across clock changes and leap days', () => {
    expect(addWeeks('2037-03-04', 1)).toBe('2037-03-11');
    expect(addWeeks('2036-02-26', 1)).toBe('2036-03-04');
    expect(addWeeks('2037-01-04', -1)).toBe('2036-12-28');
  });

  it('starts today where the family is, or in UTC for an unknown timezone', () => {
    const now = new Date('2037-12-15T20:00:00Z');
    expect(searchStartOf(now, 'America/New_York')).toBe('2037-12-15');
    expect(searchStartOf(now, 'Australia/Sydney')).toBe('2037-12-16');
    expect(searchStartOf(now, 'Not/AZone')).toBe('2037-12-15');
  });

  it('labels midnight and noon, and a lesson on the family’s own day', () => {
    expect(weeklyLabel('SU', '00:30')).toBe('Every Sunday at 12:30 AM');
    expect(weeklyLabel('FR', '12:00')).toBe('Every Friday at 12:00 PM');
    expect(lessonDateLabel('2037-12-15T20:00:00Z', 'Australia/Sydney')).toBe(
      'Wed, Dec 16',
    );
  });
});

describe('bookingApi', () => {
  it('escapes ids in paths', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
    const booking = bookingApi(api, 'org/a');
    await booking.getHold('hold?1');
    expect(api.get).toHaveBeenCalledWith('/booking/org%2Fa/holds/hold%3F1');
    await booking.setLearnerGrade('learner/1', '5');
    expect(api.put).toHaveBeenCalledWith('/booking/org%2Fa/learners/learner%2F1/grade', {
      gradeLevel: '5',
    });
    await booking.acceptPayAfter('hold-1', 'v2');
    expect(api.post).toHaveBeenCalledWith(
      '/booking/org%2Fa/holds/hold-1/accept-pay-after',
      { termsVersion: 'v2' },
    );
  });

  it('sends a class request for the workspace being booked in', async () => {
    const api = { get: vi.fn(), post: vi.fn(), put: vi.fn() };
    const request = {
      requestIntent: 'ongoing-tutoring' as const,
      studentProfileIds: ['learner-1'],
      subjects: ['Math'],
      learningGoals: '',
    };
    await bookingApi(api, 'org-1').requestClass(request);
    expect(api.post).toHaveBeenCalledWith('/onboarding/class-request', {
      ...request,
      orgId: 'org-1',
    });
  });
});
