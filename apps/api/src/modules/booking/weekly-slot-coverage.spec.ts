import type { ClassScheduleVM } from '@iconicedu/shared-types';
import { checkWeeklySlotCoverage } from './weekly-slot-coverage';

const candidate: ClassScheduleVM = {
  ids: { id: 'candidate', orgId: 'org' },
  title: 'Candidate',
  startAt: '2027-03-07T15:00:00.000Z',
  endAt: '2027-03-07T16:00:00.000Z',
  timezone: 'America/New_York',
  status: 'scheduled',
  visibility: 'private',
  participants: [],
  source: { kind: 'availability_block', ownerUserId: 'tutor' },
  recurrence: {
    ids: { id: 'weekly', orgId: 'org' },
    rule: { frequency: 'weekly', byWeekday: ['SU'] },
  },
  audit: { createdAt: '2027-01-01T00:00:00.000Z', createdBy: 'tutor' },
};

const input = {
  candidate,
  horizonEnd: new Date('2027-03-21T23:00:00.000Z'),
  occupiedSchedules: [],
  holdsAndBlocks: [],
  closures: [],
};

const thirdLessonConflict = {
  startAt: '2027-03-21T14:30:00.000Z',
  endAt: '2027-03-21T15:30:00.000Z',
};

describe('checkWeeklySlotCoverage', () => {
  it('keeps the same tutor-local time across daylight saving', () => {
    expect(checkWeeklySlotCoverage(input)?.lessons.map(({ startAt }) => startAt)).toEqual(
      [
        '2027-03-07T15:00:00.000Z',
        '2027-03-14T14:00:00.000Z',
        '2027-03-21T14:00:00.000Z',
      ],
    );
  });

  it('rejects conflicts anywhere in the offered horizon', () => {
    expect(
      checkWeeklySlotCoverage({ ...input, holdsAndBlocks: [thirdLessonConflict] }),
    ).toBeNull();
  });

  it('skips a closure and allows a hold that ends exactly when a lesson starts', () => {
    const result = checkWeeklySlotCoverage({
      ...input,
      closures: [thirdLessonConflict],
      holdsAndBlocks: [{ startAt: '2027-03-07T14:00:00.000Z', endAt: candidate.startAt }],
    });
    expect(result?.lessons).toHaveLength(2);
    expect(result?.skippedForClosure).toEqual([
      {
        startAt: '2027-03-21T14:00:00.000Z',
        endAt: '2027-03-21T15:00:00.000Z',
      },
    ]);
  });

  it('ignores a cancelled session but blocks the same active session', () => {
    const occupied = {
      ...candidate,
      ...thirdLessonConflict,
      recurrence: undefined,
      ids: { id: 'existing', orgId: 'org' },
    };
    expect(
      checkWeeklySlotCoverage({ ...input, occupiedSchedules: [occupied] }),
    ).toBeNull();
    expect(
      checkWeeklySlotCoverage({
        ...input,
        occupiedSchedules: [{ ...occupied, status: 'cancelled' }],
      })?.lessons,
    ).toHaveLength(3);
  });
});
