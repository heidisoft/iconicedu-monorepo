import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LessonChangesService } from './lesson-changes.service';

describe('guardian skip preview', () => {
  const key = '2027-01-10T15:00:00.000Z';

  function setup() {
    const query = jest.fn();
    const execute = jest.fn();
    const tx = {
      $queryRaw: query,
      $executeRaw: execute,
      tutoringLessonChange: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const service = new LessonChangesService(
      { ...tx, $transaction: jest.fn((run) => run(tx)) } as never,
      {} as never,
      {} as never,
    );
    const occurrences = jest.fn();
    service.listOccurrences = occurrences;
    service.familySelfServiceEnabled = jest.fn(async () => true);
    return { service, query, occurrences, execute, changes: tx.tutoringLessonChange };
  }

  it('rejects a second move before writing to the calendar', async () => {
    const { service, query, occurrences, execute, changes } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
          kind: 'recurring',
          status: 'active',
          tutorProfileId: 'tutor',
          learnerProfileId: 'student',
        },
      ])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    changes.findFirst.mockResolvedValueOnce({ id: 'existing-move' });
    await expect(
      service.confirmFamilyReschedule('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        startAt: '2027-01-11T15:00:00.000Z',
        operationKey: 'move-test-1',
      }),
    ).rejects.toThrow('This lesson already has a make-up');
    expect(occurrences).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(3); // Lesson, tutor and learner locks.
  });

  it('lists only future lessons in the 30-day window and preserves their occurrence keys', async () => {
    const { service, query, occurrences } = setup();
    service.now = () => new Date('2027-01-09T15:00:00.000Z');
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([{ kind: 'recurring', status: 'active' }])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    const startAt = new Date('2027-01-11T15:00:00.000Z');
    const endAt = new Date('2027-01-11T16:00:00.000Z');
    occurrences.mockResolvedValueOnce([
      { occurrenceKey: new Date(key), startAt, endAt },
      { occurrenceKey: service.now(), startAt: service.now(), endAt },
    ]);
    await expect(
      service.listFamilyUpcomingLessons('user', 'org', 'family', 'lesson'),
    ).resolves.toEqual([
      { occurrenceKey: key, startAt: startAt.toISOString(), endAt: endAt.toISOString() },
    ]);
    expect(occurrences).toHaveBeenCalledWith(
      'org',
      ['schedule'],
      service.now(),
      new Date('2027-02-08T15:00:00.000Z'),
    );
  });

  it('requires a fresh confirmation when an on-time skip becomes billable', async () => {
    const { service, query, occurrences, execute } = setup();
    service.now = () => new Date('2027-01-09T15:00:00.000Z');
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
          kind: 'recurring',
          status: 'active',
          policySnapshot: { cancellationCutoffHours: 24, lateCancellationBillable: true },
        },
      ])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    occurrences.mockResolvedValueOnce([
      { occurrenceKey: new Date(key), startAt: new Date(key) },
    ]);

    await expect(
      service.confirmSkip('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        operationKey: 'skip-test-1',
        expectedBillable: false,
      }),
    ).rejects.toThrow('The cancellation terms changed');
    expect(execute).toHaveBeenCalledTimes(1); // Only the advisory lock.
  });

  it.each([
    ['2027-01-09T14:59:59.999Z', false, 4500],
    ['2027-01-09T15:00:00.000Z', true, 0],
  ])('previews the reservation at %s without writing', async (now, billable, credit) => {
    const { service, query, occurrences } = setup();
    service.now = () => new Date(now);
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
          kind: 'recurring',
          status: 'active',
          currency: 'USD',
          billingAccountId: 'balance',
          policySnapshot: { cancellationCutoffHours: 24, lateCancellationBillable: true },
        },
      ])
      .mockResolvedValueOnce([{ id: 'schedule' }])
      .mockResolvedValueOnce([{ paid: 4000n, promo: 500n }]);
    occurrences.mockResolvedValueOnce([
      { occurrenceKey: new Date(key), startAt: new Date(key) },
    ]);

    await expect(
      service.previewSkip('user', 'org', 'family', 'lesson', key),
    ).resolves.toMatchObject({
      billable,
      estimatedCreditReturnMinor: credit,
      currency: 'USD',
      cutoffAt: '2027-01-09T15:00:00.000Z',
    });
    expect(query).toHaveBeenCalledTimes(4);
  });

  it('checks billing permission before reading the enrollment', async () => {
    const { service, query, occurrences } = setup();
    query.mockResolvedValueOnce([]);
    await expect(
      service.previewSkip('user', 'org', 'family', 'lesson', key),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
    expect(occurrences).not.toHaveBeenCalled();
  });

  it('scopes the enrollment read to the authorized family', async () => {
    const { service, query, occurrences } = setup();
    query.mockResolvedValueOnce([{ accountId: 'guardian' }]).mockResolvedValueOnce([]);
    await expect(
      service.previewSkip('user', 'org', 'family', 'lesson', key),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(query).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'org',
      'lesson',
      'family',
      'family',
    );
    expect(occurrences).not.toHaveBeenCalled();
  });

  it('refuses every family change while self-service is off, before touching the database', async () => {
    const { service, query } = setup();
    service.familySelfServiceEnabled = jest.fn(async () => false);
    const calls = [
      service.listFamilyUpcomingLessons('user', 'org', 'family', 'lesson'),
      service.listFamilyRescheduleOptions('user', 'org', 'family', 'lesson', key),
      service.previewSkip('user', 'org', 'family', 'lesson', key),
      service.confirmSkip('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        operationKey: 'skip-test-1',
        expectedBillable: false,
      }),
      service.confirmFamilyReschedule('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        startAt: '2027-01-11T15:00:00.000Z',
        operationKey: 'move-test-1',
      }),
    ];
    for (const call of calls) await expect(call).rejects.toThrow(NotFoundException);
    expect(query).not.toHaveBeenCalled();
  });
});
