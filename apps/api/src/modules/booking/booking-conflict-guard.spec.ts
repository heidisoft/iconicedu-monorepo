import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  BookingConflictGuard,
  bookingLockKeys,
  findClaimConflicts,
  proposedSchedule,
} from './booking-conflict-guard';

// Weekly Tuesday 17:00–18:00 UTC series from 5 Jan 2027.
const weekly = proposedSchedule({
  id: 'schedule-a',
  orgId: 'org-a',
  startAt: '2027-01-05T17:00:00.000Z',
  endAt: '2027-01-05T18:00:00.000Z',
  timezone: 'UTC',
  recurrence: { frequency: 'weekly', interval: 1, byday: ['TU'], timezone: 'UTC' },
});

describe('bookingLockKeys', () => {
  it('locks both roles for schedule writers in one global order', () => {
    expect(
      bookingLockKeys('org-a', {
        tutorProfileIds: ['p2', 'p1'],
        learnerProfileIds: ['p2', 'p1'],
      }),
    ).toEqual([
      'org-a:learner:p1',
      'org-a:learner:p2',
      'org-a:tutor:p1',
      'org-a:tutor:p2',
    ]);
  });

  it('gives a hold writer a subset of the same keys, so the two serialize', () => {
    const hold = bookingLockKeys('org-a', {
      tutorProfileIds: ['p1'],
      learnerProfileIds: ['p2'],
    });
    const schedule = bookingLockKeys('org-a', {
      tutorProfileIds: ['p1', 'p2'],
      learnerProfileIds: ['p1', 'p2'],
    });
    expect(hold.every((key) => schedule.includes(key))).toBe(true);
  });
});

describe('findClaimConflicts', () => {
  it('finds a claim that a later weekly occurrence overlaps', () => {
    const claim = {
      startAt: '2027-01-19T17:30:00.000Z',
      endAt: '2027-01-19T18:30:00.000Z',
    };
    expect(findClaimConflicts([weekly], [claim])).toEqual([claim]);
  });

  it('ignores claims that only touch an occurrence end to start', () => {
    expect(
      findClaimConflicts(
        [weekly],
        [{ startAt: '2027-01-12T18:00:00.000Z', endAt: '2027-01-12T19:00:00.000Z' }],
      ),
    ).toEqual([]);
  });

  it('skips occurrences the schedule cancels', () => {
    const withException = proposedSchedule({
      id: 'schedule-a',
      orgId: 'org-a',
      startAt: '2027-01-05T17:00:00.000Z',
      endAt: '2027-01-05T18:00:00.000Z',
      timezone: 'UTC',
      recurrence: {
        frequency: 'weekly',
        byday: ['TU'],
        exceptions: [{ occurrenceKey: '2027-01-12T17:00:00.000Z' }],
      },
    });
    expect(
      findClaimConflicts(
        [withException],
        [{ startAt: '2027-01-12T17:00:00.000Z', endAt: '2027-01-12T18:00:00.000Z' }],
      ),
    ).toEqual([]);
  });

  it('checks a single moved lesson', () => {
    const moved = proposedSchedule({
      id: 'schedule-a:occurrence',
      orgId: 'org-a',
      startAt: '2027-01-07T09:00:00.000Z',
      endAt: '2027-01-07T10:00:00.000Z',
      timezone: 'UTC',
    });
    expect(
      findClaimConflicts(
        [moved],
        [{ startAt: '2027-01-07T09:45:00.000Z', endAt: '2027-01-07T10:45:00.000Z' }],
      ),
    ).toHaveLength(1);
  });
});

describe('BookingConflictGuard', () => {
  function prismaWith(claims: Array<{ holdId: string; startAt: Date; endAt: Date }>) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest
        .fn()
        // expire_booking_holds, then the active-claims read.
        .mockResolvedValueOnce([{ expire_booking_holds: 0 }])
        .mockResolvedValueOnce(claims),
    };
    const prisma = {
      $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
    };
    return { tx, guard: new BookingConflictGuard(prisma as unknown as PrismaService) };
  }

  it('refuses a schedule write over an active claim without writing', async () => {
    const { guard, tx } = prismaWith([
      {
        holdId: 'hold-a',
        startAt: new Date('2027-01-12T17:00:00.000Z'),
        endAt: new Date('2027-01-12T18:00:00.000Z'),
      },
    ]);
    const write = jest.fn();
    const error = await guard
      .runScheduleWrite({
        orgId: 'org-a',
        profileIds: ['tutor-a'],
        proposed: [weekly],
        write,
      })
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'booking_conflict' });
    expect(write).not.toHaveBeenCalled();
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2); // tutor and learner keys for tutor-a
  });

  it('writes while still holding the locks when nothing conflicts', async () => {
    const { guard } = prismaWith([]);
    const write = jest.fn().mockResolvedValue('written');
    await expect(
      guard.runScheduleWrite({
        orgId: 'org-a',
        profileIds: ['tutor-a', 'learner-a'],
        proposed: [weekly],
        ignoreHoldIds: ['hold-a'],
        write,
      }),
    ).resolves.toBe('written');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('refuses a booked lesson, and lets any other session through', async () => {
    const prisma = { $queryRaw: jest.fn() };
    const guard = new BookingConflictGuard(prisma as unknown as PrismaService);
    prisma.$queryRaw.mockResolvedValueOnce([{ id: 'enrollment-a' }]);
    const error = await guard
      .refuseBookedSession('org-a', 'schedule-a')
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'booked_session' });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      guard.refuseBookedSession('org-a', 'schedule-a'),
    ).resolves.toBeUndefined();
  });

  it('refuses a series change on a booked class and says where to make it', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValueOnce([{ id: 'enrollment-a' }]),
    };
    const guard = new BookingConflictGuard(prisma as unknown as PrismaService);
    const error = await guard
      .refuseBookedSeries('org-a', 'schedule-a')
      .catch((caught) => caught);
    expect(error.getResponse()).toMatchObject({
      code: 'booked_series',
      message: expect.stringContaining('Classroom tools'),
    });
    prisma.$queryRaw.mockResolvedValueOnce([]);
    await expect(
      guard.refuseBookedSeries('org-a', 'schedule-a'),
    ).resolves.toBeUndefined();
  });
});
