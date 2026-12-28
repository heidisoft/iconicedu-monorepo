import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { BookingFunnel } from './booking-funnel';
import * as lessonContext from './lesson-change-context';
import { LessonChangesService } from './lesson-changes.service';
import { readMonthlyProgress } from '@iconicedu/api/modules/billing/monthly-offers.reader';
import { fakeBillingAuditWriter } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/modules/billing/monthly-offers.reader', () => ({
  readMonthlyProgress: jest.fn(),
}));

beforeEach(() => {
  jest.mocked(readMonthlyProgress).mockReset().mockResolvedValue(new Map());
});

describe('guardian skip preview', () => {
  const key = '2027-01-10T15:00:00.000Z';

  function setup() {
    const query = jest.fn();
    const execute = jest.fn();
    const audit = jest.fn();
    const captureForUser = jest.fn();
    const tx = {
      $queryRaw: query,
      $executeRaw: execute,
      tutoringLessonChange: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn(),
        create: jest.fn(),
      },
      auditEvent: fakeBillingAuditWriter(audit),
      lessonBillingState: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new LessonChangesService(
      { ...tx, $transaction: jest.fn((run) => run(tx)) } as never,
      {} as never,
      { evaluate: jest.fn().mockResolvedValue(null) } as never,
      new BookingFunnel({ captureForUser } as never),
    );
    const occurrences = jest.fn();
    service.listOccurrences = occurrences;
    return {
      service,
      query,
      occurrences,
      execute,
      changes: tx.tutoringLessonChange,
      audit,
      captureForUser,
    };
  }

  it('rejects a second move before writing to the calendar', async () => {
    const { service, query, occurrences, execute, changes } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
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
    expect(execute).toHaveBeenCalledTimes(1); // Only the lesson lock.
  });

  it('lists only future lessons in the 30-day window and preserves their occurrence keys', async () => {
    const { service, query, occurrences } = setup();
    service.now = () => new Date('2027-01-09T15:00:00.000Z');
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([{ status: 'active' }])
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

  it('asks again before a skip uses an allowance the family was not told about (#370)', async () => {
    const { service, query, occurrences, execute, changes } = setup();
    service.now = () => new Date('2027-01-09T15:00:00.000Z');
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
          status: 'active',
          timezone: 'UTC',
          policySnapshot: {
            cancellationCutoffHours: 24,
            lateCancellationBillable: true,
            lateCancelAllowancePerMonth: 1,
          },
        },
      ])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    changes.count.mockResolvedValue(0);
    occurrences.mockResolvedValueOnce([
      { occurrenceKey: new Date(key), startAt: new Date(key) },
    ]);
    await expect(
      service.confirmSkip('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        operationKey: 'skip-test-2',
        expectedBillable: false,
        expectedUsesAllowance: false,
      }),
    ).rejects.toThrow('The cancellation terms changed');
    expect(execute).toHaveBeenCalledTimes(1); // Only the advisory lock.
  });

  it('announces, audits and counts a family skip of a lesson moved past its old time', async () => {
    const { service, query, occurrences, execute, changes, audit, captureForUser } =
      setup();
    const movedTo = new Date('2027-01-14T15:00:00.000Z');
    // The original time has passed, so the calendar trigger stays quiet.
    service.now = () => new Date('2027-01-11T15:00:00.000Z');
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([
        {
          orgId: 'org',
          enrollmentId: 'lesson',
          status: 'active',
          timezone: 'UTC',
          policySnapshot: { cancellationCutoffHours: 24 },
        },
      ])
      .mockResolvedValueOnce([{ id: 'schedule' }])
      .mockResolvedValue([]);
    execute.mockResolvedValue(1);
    occurrences.mockResolvedValueOnce([
      {
        scheduleId: 'schedule',
        occurrenceKey: new Date(key),
        startAt: movedTo,
        endAt: new Date('2027-01-14T16:00:00.000Z'),
      },
    ]);
    changes.create.mockImplementation(async ({ data }) => ({ ...data, id: 'change' }));
    await service.confirmSkip('user', 'org', 'family', 'lesson', {
      occurrenceKey: key,
      operationKey: 'skip-test-3',
      expectedBillable: false,
      expectedUsesAllowance: false,
    });
    const announced = query.mock.calls.find(([sql]) =>
      sql.join('').includes('enqueue_event_outbox'),
    );
    expect(announced).toEqual(
      expect.arrayContaining(['session_cancel', movedTo.toISOString()]),
    );
    expect(audit).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorKind: 'guardian', actorId: 'guardian' }),
    });
    expect(captureForUser).toHaveBeenCalledWith('user', 'booking lesson cancelled', {
      orgId: 'org',
      enrollmentId: 'lesson',
      by: 'family',
      cancellation: 'family_on_time',
      charged: false,
      usedAllowance: false,
    });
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

  it.each([
    [8, { label: 'Monthly saving', basisPoints: 500, minCount: 8, expectedAfter: 7 }],
    [9, undefined],
    [7, undefined],
  ])(
    'warns when cancelling takes %i expected lessons below the monthly saving',
    async (expected, monthlyOffer) => {
      const { service, query, occurrences } = setup();
      service.now = () => new Date('2027-01-08T12:00:00.000Z');
      jest.mocked(readMonthlyProgress).mockResolvedValue(
        new Map([
          [
            'kid',
            {
              offerId: 'monthly',
              label: 'Monthly saving',
              basisPoints: 500,
              minCount: 8,
              month: '2027-01-01',
              expected,
            },
          ],
        ]),
      );
      query
        .mockResolvedValueOnce([{ accountId: 'guardian' }])
        .mockResolvedValueOnce([
          {
            status: 'active',
            currency: 'USD',
            billingAccountId: 'balance',
            learnerProfileId: 'kid',
            timezone: 'UTC',
            policySnapshot: {
              cancellationCutoffHours: 24,
              lateCancellationBillable: true,
            },
          },
        ])
        .mockResolvedValueOnce([{ id: 'schedule' }])
        .mockResolvedValueOnce([{ paid: 4000n, promo: 500n }]);
      occurrences.mockResolvedValueOnce([
        { occurrenceKey: new Date(key), startAt: new Date(key) },
      ]);

      const preview = await service.previewSkip('user', 'org', 'family', 'lesson', key);
      expect(preview.monthlyOffer).toEqual(monthlyOffer);
      expect(readMonthlyProgress).toHaveBeenCalledWith(expect.anything(), {
        orgId: 'org',
        learnerProfileIds: ['kid'],
        today: '2027-01-08',
        now: new Date('2027-01-08T12:00:00.000Z'),
      });
    },
  );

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
});

describe('tutor lesson changes and my lessons', () => {
  const key = '2027-01-10T15:00:00.000Z';
  const now = new Date('2027-01-08T15:00:00.000Z');

  function setup() {
    const query = jest.fn();
    // ADR-032 tutor options are read on their own, so the ordered answers below stay
    // about the booking. None means the standard setting: tutors may move and cancel.
    const optionRules = jest.fn().mockResolvedValue([]);
    const isOptionRead = (sql: unknown) =>
      Array.isArray(sql) && sql.join('').includes('tutor_option_rules');
    const execute = jest.fn().mockResolvedValue(1);
    const audit = jest.fn();
    const captureForUser = jest.fn();
    const evaluate = jest.fn().mockResolvedValue({ status: 'not_billable' });
    const tx = {
      $queryRaw: (sql: unknown, ...values: unknown[]) =>
        isOptionRead(sql) ? optionRules(sql, ...values) : query(sql, ...values),
      $executeRaw: execute,
      tutoringLessonChange: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(async ({ data }) => ({
          reservedAgainMinor: 0n,
          replacementStartAt: null,
          allowanceMonth: null,
          ...data,
          id: 'change',
        })),
      },
      auditEvent: fakeBillingAuditWriter(audit),
      lessonBillingState: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new LessonChangesService(
      { ...tx, $transaction: jest.fn((run) => run(tx)) } as never,
      {} as never,
      { evaluate } as never,
      new BookingFunnel({ captureForUser } as never),
    );
    service.now = () => now;
    const occurrences = jest.fn().mockResolvedValue([
      {
        scheduleId: 'schedule',
        occurrenceKey: new Date(key),
        startAt: new Date(key),
        endAt: new Date('2027-01-10T16:00:00.000Z'),
      },
    ]);
    service.listOccurrences = occurrences;
    return {
      service,
      query,
      optionRules,
      execute,
      audit,
      captureForUser,
      evaluate,
      changes: tx.tutoringLessonChange,
    };
  }

  const context = {
    orgId: 'org',
    enrollmentId: 'lesson',
    classroomId: 'classroom',
    classroomTitle: 'Math with Ada',
    status: 'active',
    timezone: 'UTC',
    tutorProfileId: 'tutor-profile',
    learnerProfileId: 'student',
    policySnapshot: { cancellationCutoffHours: 24, lateCancellationBillable: true },
  };

  it('refuses anyone but the classroom tutor before reading the booking', async () => {
    const { service, query, execute } = setup();
    query.mockResolvedValueOnce([]);
    await expect(
      service.confirmTutorCancel('user', 'org', 'lesson', {
        occurrenceKey: key,
        reason: 'Unwell',
        operationKey: 'tutor-cancel-1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1); // Only the lesson lock.
  });

  const optionOff = (option: string) => ({
    id: `${option}-off`,
    option,
    scope: 'organization',
    subjectId: null,
    tutorProfileId: null,
    enabled: false,
    effectiveFrom: new Date('2027-01-01T00:00:00.000Z'),
  });

  it('refuses a tutor whose academy turned cancelling off, before reading the booking', async () => {
    const { service, query, optionRules, changes } = setup();
    query.mockResolvedValueOnce([
      { accountId: 'tutor-account', tutorProfileId: 'tutor-profile', subjectId: 'maths' },
    ]);
    optionRules.mockResolvedValueOnce([optionOff('cancel_lessons')]);
    await expect(
      service.confirmTutorCancel('user', 'org', 'lesson', {
        occurrenceKey: key,
        reason: 'Unwell',
        operationKey: 'tutor-cancel-off',
      }),
    ).rejects.toThrow('hasn’t turned on cancelling lessons');
    expect(query).toHaveBeenCalledTimes(1);
    expect(changes.create).not.toHaveBeenCalled();
  });

  it('refuses to offer or check a move when moving is off', async () => {
    const { service, query, optionRules } = setup();
    const tutor = [
      { accountId: 'tutor-account', tutorProfileId: 'tutor-profile', subjectId: 'maths' },
    ];
    query.mockResolvedValue(tutor);
    optionRules.mockResolvedValue([optionOff('move_lessons')]);
    await expect(
      service.listTutorRescheduleOptions('user', 'org', 'lesson', key),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.checkTutorReschedule(
        'user',
        'org',
        'lesson',
        key,
        '2027-01-12T15:00:00.000Z',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.confirmTutorReschedule('user', 'org', 'lesson', {
        occurrenceKey: key,
        startAt: '2027-01-12T15:00:00.000Z',
        reason: 'Clash',
        operationKey: 'tutor-move-off',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('asks the tutor to say why', async () => {
    const { service, query } = setup();
    await expect(
      service.confirmTutorCancel('user', 'org', 'lesson', {
        occurrenceKey: key,
        reason: '  ',
        operationKey: 'tutor-cancel-2',
      }),
    ).rejects.toThrow('Say why the lesson is changing');
    expect(query).not.toHaveBeenCalled();
  });

  it('cancels as the tutor: off the calendar, never billable, audited as the tutor', async () => {
    const { service, query, execute, audit, captureForUser, changes } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'tutor-account' }])
      .mockResolvedValueOnce([context])
      .mockResolvedValueOnce([{ id: 'schedule' }])
      .mockResolvedValue([]);
    // Inside the late-cancel window: a family would be charged, the tutor's cancel is not.
    service.now = () => new Date('2027-01-10T10:00:00.000Z');
    const result = await service.confirmTutorCancel('user', 'org', 'lesson', {
      occurrenceKey: key,
      reason: ' Unwell ',
      operationKey: 'tutor-cancel-3',
    });
    expect(result).toMatchObject({
      kind: 'cancellation',
      cancellation: 'tutor',
      billable: false,
    });
    expect(changes.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reason: 'Unwell',
        actorAccountId: 'tutor-account',
        policySnapshot: expect.objectContaining({ cancelledBy: 'tutor' }),
      }),
    });
    const calendar = execute.mock.calls.map(([sql]) => sql.join(''));
    expect(
      calendar.some((sql) => sql.includes('class_schedule_recurrence_exceptions')),
    ).toBe(true);
    expect(audit).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorKind: 'tutor', actorId: 'tutor-account' }),
    });
    expect(captureForUser).toHaveBeenCalledWith(
      'user',
      'booking lesson cancelled',
      expect.objectContaining({ by: 'tutor', charged: false }),
    );
  });

  it('refuses a second move of the same lesson', async () => {
    const { service, query, changes, execute } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'tutor-account' }])
      .mockResolvedValueOnce([context])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    changes.findFirst.mockResolvedValueOnce({ id: 'earlier-move' });
    await expect(
      service.confirmTutorReschedule('user', 'org', 'lesson', {
        occurrenceKey: key,
        startAt: '2027-01-11T15:00:00.000Z',
        reason: 'Conference',
        operationKey: 'tutor-move-1',
      }),
    ).rejects.toThrow('already been moved once');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  describe('moving to any time', () => {
    const busy = jest.spyOn(lessonContext, 'findOccupancyConflicts');
    beforeEach(() => busy.mockReset().mockResolvedValue([]));
    afterAll(() => busy.mockRestore());

    // Weekly hours: Mondays 15:00 to 17:00, UTC.
    const hours = { timezone: 'UTC', availability: { Mon: [15, 16] } };
    function tutorReads(query: jest.Mock) {
      query
        .mockResolvedValueOnce([{ accountId: 'tutor-account' }])
        .mockResolvedValueOnce([context])
        .mockResolvedValueOnce([{ id: 'schedule' }])
        .mockImplementation(async (sql: TemplateStringsArray) =>
          sql.join('').includes('educator_availabilities') ? [hours] : [],
        );
    }
    const move = (startAt: string, expectedOutsideAvailability?: boolean) => ({
      occurrenceKey: key,
      startAt,
      reason: 'Conference',
      operationKey: 'tutor-move-2',
      ...(expectedOutsideAvailability === undefined
        ? {}
        : { expectedOutsideAvailability }),
    });
    const overrides = (execute: jest.Mock) =>
      execute.mock.calls.filter(([sql]) => sql.join('').includes('recurrence_overrides'));

    it('moves outside the weekly hours once the tutor was told, and records it', async () => {
      const { service, query, execute, changes } = setup();
      tutorReads(query);
      await service.confirmTutorReschedule(
        'user',
        'org',
        'lesson',
        move('2027-01-12T21:30:00.000Z', true),
      );
      expect(overrides(execute)).toHaveLength(1);
      expect(changes.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          replacementEndAt: new Date('2027-01-12T22:30:00.000Z'),
          policySnapshot: expect.objectContaining({ outsideAvailability: true }),
        }),
      });
      // The lesson's own time doesn't block moving it by half an hour.
      expect(busy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          moving: expect.objectContaining({ startAt: new Date(key) }),
        }),
      );
    });

    it('asks again when the tutor was not told the time is outside their hours', async () => {
      const { service, query, execute } = setup();
      tutorReads(query);
      await expect(
        service.confirmTutorReschedule(
          'user',
          'org',
          'lesson',
          move('2027-01-12T21:30:00.000Z'),
        ),
      ).rejects.toThrow('outside your weekly hours');
      expect(overrides(execute)).toHaveLength(0);
    });

    it('records a half-hour start inside the weekly hours as an ordinary move', async () => {
      const { service, query, changes } = setup();
      tutorReads(query);
      await service.confirmTutorReschedule(
        'user',
        'org',
        'lesson',
        move('2027-01-11T15:30:00.000Z'),
      );
      expect(changes.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          movedBy: 'tutor',
          policySnapshot: expect.objectContaining({ outsideAvailability: false }),
        }),
      });
    });

    it.each([
      ['2027-01-09T10:00:00.000Z', 'at least 24 hours'],
      ['2027-01-07T10:00:00.000Z', 'in the future'],
      ['2027-01-25T15:00:00.000Z', 'within 14 days'],
      [key, 'already at this time'],
    ])('refuses %s: %s', async (startAt, why) => {
      const { service, query, execute } = setup();
      tutorReads(query);
      await expect(
        service.confirmTutorReschedule('user', 'org', 'lesson', move(startAt, true)),
      ).rejects.toThrow(why);
      expect(overrides(execute)).toHaveLength(0);
    });

    it('still refuses a time someone is busy, held, away or closed', async () => {
      const { service, query, execute } = setup();
      tutorReads(query);
      busy.mockResolvedValue([{ startAt: key, endAt: key }]);
      await expect(
        service.confirmTutorReschedule(
          'user',
          'org',
          'lesson',
          move('2027-01-12T21:30:00.000Z', true),
        ),
      ).rejects.toThrow('already have something then');
      expect(overrides(execute)).toHaveLength(0);
    });

    it('tells the tutor about a picked time before they confirm', async () => {
      const { service, query, execute } = setup();
      tutorReads(query);
      await expect(
        service.checkTutorReschedule(
          'user',
          'org',
          'lesson',
          key,
          '2027-01-12T21:30:00.000Z',
        ),
      ).resolves.toEqual({
        startAt: '2027-01-12T21:30:00.000Z',
        endAt: '2027-01-12T22:30:00.000Z',
        refusal: null,
        outsideAvailability: true,
      });
      expect(execute).not.toHaveBeenCalled();
    });

    it('refuses anyone but the tutor a check, before reading the booking', async () => {
      const { service, query } = setup();
      query.mockResolvedValueOnce([]);
      await expect(
        service.checkTutorReschedule('user', 'org', 'lesson', key, key),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(query).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    // An hour before: late under the 24-hour policy, but free after the tutor's move.
    ['2027-01-12T20:30:00.000Z', '2027-01-12T21:30:00.000Z', false],
    // Since moved elsewhere: the usual terms apply again.
    ['2027-01-12T20:30:00.000Z', '2027-01-12T22:00:00.000Z', true],
    // The family chose this time themselves.
    ['2027-01-12T20:30:00.000Z', '2027-01-12T21:30:00.000Z', true, 'family'],
  ])(
    'lets the family cancel free only while the lesson is where the tutor moved it (%s, %s)',
    async (at, startAt, billable, movedBy = 'tutor') => {
      const { service, query, changes } = setup();
      service.now = () => new Date(at);
      service.listOccurrences = async () => [
        {
          scheduleId: 'schedule',
          occurrenceKey: new Date(key),
          startAt: new Date(startAt),
          endAt: new Date(Date.parse(startAt) + 3_600_000),
        },
      ];
      query
        .mockResolvedValueOnce([{ accountId: 'guardian' }])
        .mockResolvedValueOnce([context])
        .mockResolvedValueOnce([{ id: 'schedule' }]);
      changes.findFirst.mockResolvedValue({
        movedBy,
        replacementStartAt: new Date('2027-01-12T21:30:00.000Z'),
      });
      const preview = await service.previewSkip('user', 'org', 'family', 'lesson', key);
      expect(preview).toMatchObject({
        billable,
        coveredByAllowance: false,
        cancellation: billable ? 'family_late' : 'family_on_time',
      });
      expect(preview.freeAfterTutorMove).toBe(billable ? undefined : true);
    },
  );

  describe('answering a tutor’s move', () => {
    beforeEach(() => {
      jest.spyOn(lessonContext, 'findOccupancyConflicts').mockResolvedValue([]);
    });
    afterEach(() => jest.restoreAllMocks());

    // Moved by the tutor from Sunday 15:00 to Monday 15:30.
    const movedTo = '2027-01-11T15:30:00.000Z';
    const tutorMove = {
      movedBy: 'tutor',
      scheduledStartAt: new Date(key),
      scheduledEndAt: new Date('2027-01-10T16:00:00.000Z'),
      replacementStartAt: new Date(movedTo),
    };
    function familyReads(setupResult: ReturnType<typeof setup>) {
      const { service, query, changes } = setupResult;
      service.listOccurrences = async () => [
        {
          scheduleId: 'schedule',
          occurrenceKey: new Date(key),
          startAt: new Date(movedTo),
          endAt: new Date('2027-01-11T16:30:00.000Z'),
        },
      ];
      changes.findFirst.mockResolvedValue(tutorMove);
      query
        .mockResolvedValueOnce([{ accountId: 'guardian' }])
        .mockResolvedValueOnce([context])
        .mockResolvedValueOnce([{ id: 'schedule' }])
        .mockImplementation(async (sql: TemplateStringsArray) =>
          sql.join('').includes('educator_availabilities')
            ? [{ timezone: 'UTC', availability: { Sun: [15, 16], Mon: [15, 16] } }]
            : [],
        );
    }
    const pick = (startAt: string) => ({
      occurrenceKey: key,
      startAt,
      operationKey: 'family-answer-1',
    });

    it('lets the family pick another time, as a new calendar entry so everyone is told', async () => {
      const all = setup();
      familyReads(all);
      await all.service.confirmFamilyReschedule(
        'user',
        'org',
        'family',
        'lesson',
        pick('2027-01-11T16:00:00.000Z'),
      );
      expect(all.changes.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          movedBy: 'family',
          scheduledStartAt: new Date(movedTo),
          replacementStartAt: new Date('2027-01-11T16:00:00.000Z'),
        }),
      });
      const calendar = all.execute.mock.calls
        .map(([sql]) => sql.join(''))
        .filter((sql) => sql.includes('recurrence_overrides'));
      expect(calendar).toHaveLength(2);
      expect(calendar[0]).toContain('delete from');
      expect(calendar[1]).toContain('insert into');
    });

    it('never offers the time the tutor moved away from', async () => {
      const all = setup();
      familyReads(all);
      const options = await all.service.listFamilyRescheduleOptions(
        'user',
        'org',
        'family',
        'lesson',
        key,
      );
      const starts = options.map((option) => option.startAt);
      expect(starts).not.toContain(key);
      expect(starts).toContain('2027-01-10T16:00:00.000Z');
    });

    it('offers nothing once the family has answered', async () => {
      const all = setup();
      familyReads(all);
      all.changes.findFirst.mockResolvedValue({ ...tutorMove, movedBy: 'family' });
      await expect(
        all.service.listFamilyRescheduleOptions('user', 'org', 'family', 'lesson', key),
      ).resolves.toEqual([]);
    });

    it.each([
      ['family', 'active', true],
      ['family', 'paused', false],
      ['tutor', 'active', false],
    ])(
      'tells the %s of an %s class whether it can move again: %s',
      async (role, status, can) => {
        const { service, query, changes } = setup();
        service.listOccurrences = async () => [
          {
            scheduleId: 'schedule',
            occurrenceKey: new Date(key),
            startAt: new Date(movedTo),
            endAt: new Date('2027-01-11T16:30:00.000Z'),
          },
        ];
        query
          .mockResolvedValueOnce([
            { enrollmentId: 'lesson', familyId: 'family', role, status },
          ])
          .mockResolvedValueOnce([context])
          .mockResolvedValueOnce([{ id: 'schedule' }]);
        changes.findMany.mockResolvedValueOnce([
          { ...tutorMove, occurrenceKey: new Date(key) },
        ]);
        const { lessons } = await service.listMyLessons('user', 'org');
        expect(lessons[0]).toMatchObject({
          canReschedule: can,
          freeAfterTutorMove: true,
        });
      },
    );
  });

  it('lists upcoming lessons with the caller’s role and what they may change', async () => {
    const { service, query, changes } = setup();
    query
      .mockResolvedValueOnce([
        {
          enrollmentId: 'lesson',
          familyId: 'family',
          role: 'tutor',
          status: 'active',
          subject: 'Math',
          learnerName: 'Kayla',
          tutorName: 'Ada',
          tutorProfileId: 'tutor-profile',
          subjectId: 'maths',
        },
      ])
      .mockResolvedValueOnce([context])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    changes.findMany.mockResolvedValueOnce([{ occurrenceKey: new Date(key) }]);
    const mine = await service.listMyLessons('user', 'org');
    expect(mine.until).toBe('2027-03-09T15:00:00.000Z');
    expect(mine.lessons).toEqual([
      expect.objectContaining({
        role: 'tutor',
        familyId: 'family',
        classroomId: 'classroom',
        classroomTitle: 'Math with Ada',
        learnerName: 'Kayla',
        scheduleId: 'schedule',
        occurrenceKey: key,
        moved: true,
        canReschedule: false,
        canCancel: true,
      }),
    ]);
  });

  it('hides what the academy turned off for a tutor, and never for a family', async () => {
    const { service, query, optionRules } = setup();
    const row = {
      enrollmentId: 'lesson',
      familyId: 'family',
      status: 'active',
      subject: 'Math',
      learnerName: 'Kayla',
      tutorName: 'Ada',
      tutorProfileId: 'tutor-profile',
      subjectId: 'maths',
    };
    query
      .mockResolvedValueOnce([
        { ...row, role: 'tutor' },
        { ...row, enrollmentId: 'mine', role: 'family' },
      ])
      .mockResolvedValue([context]);
    optionRules.mockResolvedValueOnce([
      { ...optionOff('move_lessons'), scope: 'subject', subjectId: 'maths' },
      optionOff('cancel_lessons'),
    ]);
    service.listOccurrences = jest.fn().mockResolvedValue([
      {
        scheduleId: 'schedule',
        occurrenceKey: new Date(key),
        startAt: new Date(key),
        endAt: new Date('2027-01-10T16:00:00.000Z'),
      },
    ]);
    const mine = await service.listMyLessons('user', 'org');
    const byRole = Object.fromEntries(
      mine.lessons.map((lesson) => [lesson.role, lesson]),
    );
    expect(byRole.tutor).toMatchObject({
      canReschedule: false,
      canCancel: false,
      academyHandles: ['move', 'cancel'],
    });
    expect(byRole.family!.academyHandles).toBeUndefined();
    expect(byRole.family).toMatchObject({ canCancel: true });
  });

  it('leaves a lesson change to the academy when the add-on is off for a role (ADR-042 §5)', async () => {
    const { service, query, changes } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'guardian' }])
      .mockResolvedValueOnce([{ ...context, shared: false, familiesOff: true }])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    await expect(
      service.confirmSkip('user', 'org', 'family', 'lesson', {
        occurrenceKey: key,
        operationKey: 'skip-off-1',
        expectedBillable: false,
      }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'lesson_changes_academy' },
    });
    expect(changes.create).not.toHaveBeenCalled();
  });

  it('never lets one family or the tutor move a group lesson (ADR-042 §4)', async () => {
    const { service, query, changes } = setup();
    query
      .mockResolvedValueOnce([{ accountId: 'tutor', tutorProfileId: 'tutor-profile' }])
      .mockResolvedValueOnce([{ ...context, shared: true }])
      .mockResolvedValueOnce([{ id: 'schedule' }]);
    await expect(
      service.confirmTutorCancel('user', 'org', 'lesson', {
        occurrenceKey: key,
        reason: 'Ill today',
        operationKey: 'cancel-group-1',
      }),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'lesson_changes_group_class' },
    });
    expect(changes.create).not.toHaveBeenCalled();
  });

  it('lists a group lesson once for its tutor, with every student and nothing to change', async () => {
    const { service, query } = setup();
    const row = {
      familyId: 'family',
      role: 'tutor',
      status: 'active',
      subject: 'Math',
      tutorName: 'Ada',
      tutorProfileId: 'tutor-profile',
      subjectId: 'maths',
    };
    query
      .mockResolvedValueOnce([
        { ...row, enrollmentId: 'one', learnerName: 'Kayla' },
        { ...row, enrollmentId: 'two', learnerName: 'Leo' },
      ])
      .mockResolvedValue([{ ...context, shared: true, id: 'schedule' }]);
    const { lessons } = await service.listMyLessons('user', 'org');
    expect(lessons).toEqual([
      expect.objectContaining({
        learnerName: 'Kayla, Leo',
        canReschedule: false,
        canCancel: false,
        academyHandles: ['move', 'cancel'],
      }),
    ]);
  });
});
