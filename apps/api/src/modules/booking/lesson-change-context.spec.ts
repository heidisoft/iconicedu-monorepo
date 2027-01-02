import * as reader from './booking-occupancy-reader';
import { findOccupancyConflicts } from './lesson-change-context';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({}),
}));

const weekly = (id: string, startAt: string, endAt: string) => ({
  ids: { id },
  source: { kind: 'class_session' },
  startAt,
  endAt,
  timezone: 'UTC',
  status: 'scheduled',
  recurrence: { rule: { frequency: 'weekly', timezone: 'UTC' } },
});

describe('findOccupancyConflicts with one lesson moving', () => {
  const lesson = {
    startAt: '2027-01-11T15:00:00.000Z',
    endAt: '2027-01-11T16:00:00.000Z',
  };
  const at = (startAt: string, endAt: string) => ({ startAt, endAt });
  const find = (proposed: { startAt: string; endAt: string }, moving = true) =>
    findOccupancyConflicts({} as never, {
      orgId: 'org',
      tutorProfileId: 'tutor',
      learnerProfileId: 'learner',
      classroomScheduleIds: [],
      proposed: [proposed],
      ...(moving
        ? { moving: { scheduleId: 'own', startAt: new Date(lesson.startAt) } }
        : {}),
    });

  beforeEach(() => {
    jest.spyOn(reader, 'readBookingOccupancy').mockResolvedValue({
      closures: [],
      forTutor: () => ({
        occupiedSchedules: [
          weekly('own', lesson.startAt, lesson.endAt),
          weekly('other', '2027-01-11T17:00:00.000Z', '2027-01-11T18:00:00.000Z'),
        ],
        holdsAndBlocks: [],
      }),
    } as never);
  });
  afterEach(() => jest.restoreAllMocks());

  it('lets the lesson overlap its own old time', async () => {
    const halfHourLater = at('2027-01-11T15:30:00.000Z', '2027-01-11T16:30:00.000Z');
    await expect(find(halfHourLater)).resolves.toEqual([]);
    await expect(find(halfHourLater, false)).resolves.toHaveLength(1);
  });

  it('still blocks another class, and the same class in another week', async () => {
    await expect(
      find(at('2027-01-11T16:30:00.000Z', '2027-01-11T17:30:00.000Z')),
    ).resolves.toHaveLength(1);
    await expect(
      find(at('2027-01-18T15:30:00.000Z', '2027-01-18T16:30:00.000Z')),
    ).resolves.toHaveLength(1);
  });
});
