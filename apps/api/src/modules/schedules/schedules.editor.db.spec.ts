/**
 * Saving a classroom's schedules from the full editor, against a real database: the
 * real service, SQL functions and triggers, read back the way the calendar reads them.
 * Run as described in schedules.series-edit.db.spec.ts.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  buildClassSchedulesByIds,
  expandRecurringEvents,
} from '@iconicedu/live-sessions-core';
import { getLocalDate, getLocalTime, toUtcFromLocal } from '@iconicedu/utils';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { BookingConflictGuard } from '@iconicedu/api/modules/booking/booking-conflict-guard';
import { SchedulesService } from './schedules.service';
import type { RecurrenceRowInput, ScheduleRowInput } from './dto/replace-schedules.dto';

jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn(async () => null),
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb =
  databaseUrl && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? describe
    : describe.skip;

const ids = {
  user: randomUUID(),
  org: randomUUID(),
  account: randomUUID(),
  profile: randomUUID(),
};
const NY = 'America/New_York';
const at = (date: string, time: string, timezone = NY) =>
  toUtcFromLocal(date, time, timezone)!;
// 2037 has the calendar of 2026. A Tuesday; the class meets on Wednesdays at 9:00.
const NOW = new Date(at('2037-12-15', '10:00'));

type Edit = {
  id?: string | null;
  start?: string;
  time?: string;
  minutes?: number;
  timezone?: string;
  days?: string[] | null;
  frequency?: string;
  interval?: number;
  count?: number | null;
  until?: string | null;
  cancelled?: string[];
  moved?: Array<{ date: string; to: string; time: string }>;
  repeats?: boolean;
};

/** One schedule as the editor sends it: one-off changes are keyed by the time in the form. */
function row({
  id = null,
  start = '2037-12-02',
  time = '09:00',
  minutes = 60,
  timezone = NY,
  days = ['WE'],
  frequency = 'weekly',
  interval = 1,
  count = null,
  until = null,
  cancelled = [],
  moved = [],
  repeats = true,
}: Edit): ScheduleRowInput {
  const startAt = at(start, time, timezone);
  const plus = (value: string) =>
    new Date(Date.parse(value) + minutes * 60_000).toISOString();
  const recurrence: RecurrenceRowInput = {
    frequency,
    interval,
    count,
    until,
    timezone,
    rawRrule: count ? `FREQ=WEEKLY;COUNT=${count}` : null,
    bysecond: null,
    byminute: [Number(time.slice(3))],
    byhour: [Number(time.slice(0, 2))],
    byday: days,
    bymonthday: null,
    byyearday: null,
    byweekno: null,
    bymonth: null,
    bysetpos: null,
    wkst: 'MO',
    exceptions: cancelled.map((date) => ({
      occurrenceKey: at(date, time, timezone),
      reason: 'Holiday',
    })),
    overrides: moved.map((move) => ({
      occurrenceKey: at(move.date, time, timezone),
      patch: {
        startAt: at(move.to, move.time, timezone),
        endAt: new Date(
          Date.parse(at(move.to, move.time, timezone)) + 3_600_000,
        ).toISOString(),
        reason: null,
      },
    })),
  };
  return {
    id,
    startAt,
    endAt: plus(startAt),
    timezone,
    recurrence: repeats ? recurrence : null,
  };
}

describeDb('classroom editor schedule saves (database)', () => {
  let prisma: PrismaClient;
  let service: SchedulesService;
  let space: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    await prisma.$executeRaw`insert into auth.users (id) values (${ids.user}::uuid)`;
    await prisma.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Schedule editor spec', ${`schedule-editor-${ids.org}`})`;
    await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id) values (${ids.account}::uuid, ${ids.org}::uuid, ${ids.user}::uuid)`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values (${ids.profile}::uuid, ${ids.org}::uuid, ${ids.account}::uuid, 'staff')`;
  });
  afterAll(async () => {
    await prisma.$executeRaw`delete from public.class_session_completions where org_id = ${ids.org}::uuid`;
    await prisma.$executeRaw`delete from public.class_schedules where org_id = ${ids.org}::uuid`;
    await prisma.$executeRaw`delete from public.accounts where org_id = ${ids.org}::uuid`;
    await prisma.$executeRaw`delete from public.profile_change_events where org_id = ${ids.org}::uuid`;
    await prisma.$executeRaw`delete from public.orgs where id = ${ids.org}::uuid`;
    await prisma.$executeRaw`delete from auth.users where id = ${ids.user}::uuid`;
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    service = new SchedulesService(undefined, new BookingConflictGuard(prisma as never));
    service.now = () => NOW;
    space = randomUUID();
    await prisma.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title) values (${space}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  });

  const save = async (...edits: Edit[]) => {
    const { scheduleIds } = await service.replaceSchedulesForLearningSpaceAs(
      {
        orgId: ids.org,
        learningSpaceId: space,
        channelId: null as never,
        createdBy: ids.profile,
        title: 'Algebra',
        description: null,
        themeKey: null,
        participants: [],
        schedules: edits.map(row),
        removedScheduleIds: [],
      },
      ids.profile,
    );
    return scheduleIds;
  };
  const create = async (edit: Edit = {}) => {
    const [id] = await save(edit);
    jest.mocked(publishActivityEvent).mockClear();
    return id!;
  };

  /** What the calendar shows: "12-16 09:00", with marks. */
  async function calendar(to = '2038-01-07') {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.class_schedules
       where source_learning_space_id = ${space}::uuid and deleted_at is null`;
    if (!rows.length) return [];
    const schedules = await buildClassSchedulesByIds(
      createSupabaseServiceClient() as never,
      ids.org,
      rows.map(({ id }) => id),
      { strict: true },
    );
    return expandRecurringEvents(
      schedules,
      new Date('2037-11-01T12:00:00Z'),
      new Date(`${to}T12:00:00Z`),
      'UTC',
    )
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .map(
        (event) =>
          `${getLocalDate(event.startAt, NY)!.slice(5)} ${getLocalTime(event.startAt, NY)}` +
          (event.status === 'scheduled' ? '' : ` ${event.status}`),
      );
  }
  const announced = async () =>
    (
      await prisma.$queryRaw<Array<{ id: string }>>`
        select id from public.event_outbox
         where org_id = ${ids.org}::uuid and event_kind in ('session_cancel', 'session_reschedule')`
    ).length;
  const published = () =>
    jest.mocked(publishActivityEvent).mock.calls.map(([event]) => event.eventType);
  const scheduleCount = async () =>
    (
      await prisma.$queryRaw<Array<{ id: string }>>`
        select id from public.class_schedules
         where source_learning_space_id = ${space}::uuid and deleted_at is null`
    ).length;

  it('changes the time of coming sessions and leaves the ones already held', async () => {
    const id = await create();
    const [newId] = await save({ id, time: '11:00' });
    expect(await calendar()).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-16 11:00',
      '12-23 11:00',
      '12-30 11:00',
      '01-06 11:00',
    ]);
    expect(newId).not.toBe(id);
    expect(published()).toEqual(['class.schedule.created', 'class.schedule.ended']);
  });

  it('keeps cancelled and moved sessions, without announcing them again', async () => {
    const oneOffs = {
      cancelled: ['2037-12-09', '2037-12-23'],
      moved: [{ date: '2037-12-30', to: '2037-12-31', time: '15:00' }],
    };
    const id = await create(oneOffs);
    const before = await announced();
    await prisma.$executeRaw`update public.class_schedule_recurrence_exceptions set suppress_notifications = true where org_id = ${ids.org}::uuid`;
    await save({ id, time: '11:00', ...oneOffs });
    expect(await calendar()).toEqual([
      '12-02 09:00',
      '12-09 09:00 cancelled',
      '12-16 11:00',
      '12-23 11:00 cancelled',
      '12-31 15:00 rescheduled',
      '01-06 11:00',
    ]);
    expect(await announced()).toBe(before);
    const quiet = await prisma.$queryRaw<Array<{ suppress_notifications: boolean }>>`
      select e.suppress_notifications from public.class_schedule_recurrence_exceptions e
        join public.class_schedule_recurrence r on r.id = e.recurrence_id
        join public.class_schedules s on s.id = r.schedule_id
       where s.source_learning_space_id = ${space}::uuid`;
    expect(quiet.map((row) => row.suppress_notifications)).toEqual([true, true]);
  });

  it('announces only the session cancelled in this save', async () => {
    const id = await create({ cancelled: ['2037-12-23'] });
    const before = await announced();
    await save({ id, cancelled: ['2037-12-23', '2037-12-30'] });
    expect(await announced()).toBe(before + 1);
    await save({
      id,
      time: '11:00',
      cancelled: ['2037-12-23', '2037-12-30', '2038-01-06'],
    });
    expect(await announced()).toBe(before + 2);
    expect(await calendar()).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-16 11:00',
      '12-23 11:00 cancelled',
      '12-30 11:00 cancelled',
      '01-06 11:00 cancelled',
    ]);
  });

  it('restores a cancelled session', async () => {
    const id = await create({ cancelled: ['2037-12-23'] });
    expect(await save({ id })).toEqual([id]);
    expect(await calendar('2037-12-24')).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-16 09:00',
      '12-23 09:00',
    ]);
  });

  it('changes the day, dropping later one-off changes that have no session now', async () => {
    const oneOffs = {
      cancelled: ['2037-12-23'],
      moved: [{ date: '2037-12-30', to: '2037-12-31', time: '15:00' }],
    };
    const id = await create(oneOffs);
    await save({ id, start: '2037-12-04', days: ['FR'], ...oneOffs });
    expect(await calendar()).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-18 09:00',
      '12-25 09:00',
      '01-01 09:00',
    ]);
  });

  it('adds a day without inventing past sessions', async () => {
    const id = await create();
    await save({ id, start: '2037-11-30', days: ['MO', 'WE'] });
    expect(await calendar('2037-12-24')).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-16 09:00',
      '12-21 09:00',
      '12-23 09:00',
    ]);
  });

  it('moves the rest of today to the next session when today’s is over', async () => {
    const id = await create({ start: '2037-12-01', days: ['TU'] });
    await save({ id, start: '2037-12-01', days: ['TU'], time: '15:00' });
    expect(await calendar('2037-12-24')).toEqual([
      '12-01 09:00',
      '12-08 09:00',
      '12-15 09:00',
      '12-22 15:00',
    ]);
  });

  it('keeps a session that was moved up and held already', async () => {
    const moved = [{ date: '2037-12-16', to: '2037-12-14', time: '09:00' }];
    const id = await create({ moved });
    await save({ id, time: '11:00', moved });
    expect(await calendar('2037-12-24')).toEqual([
      '12-02 09:00',
      '12-09 09:00',
      '12-14 09:00 rescheduled',
      '12-23 11:00',
    ]);
  });

  it('changes the length of coming sessions only', async () => {
    const id = await create();
    await save({ id, minutes: 90 });
    const rows = await prisma.$queryRaw<Array<{ minutes: number; mine: boolean }>>`
      select (extract(epoch from end_at - start_at) / 60)::int as minutes, id = ${id}::uuid as mine
        from public.class_schedules where source_learning_space_id = ${space}::uuid
       order by start_at`;
    expect(rows).toEqual([
      { minutes: 60, mine: true },
      { minutes: 90, mine: false },
    ]);
  });

  it('counts the sessions already held towards a total', async () => {
    const id = await create({ count: 5, cancelled: ['2037-12-02'] });
    await save({ id, count: 4, time: '11:00', cancelled: ['2037-12-02'] });
    expect(await calendar('2038-01-28')).toEqual([
      '12-02 09:00 cancelled',
      '12-09 09:00',
      '12-16 11:00',
      '12-23 11:00',
      '12-30 11:00',
    ]);
  });

  it('keeps an every-other-week class on its weeks', async () => {
    const id = await create({ interval: 2 });
    await save({ id, interval: 2, time: '11:00' });
    expect(await calendar()).toEqual(['12-02 09:00', '12-16 11:00', '12-30 11:00']);
  });

  it('refuses to change several days every other week partway through a cycle', async () => {
    const edit = { start: '2037-11-30', days: ['MO', 'WE'], interval: 2 };
    const id = await create(edit);
    const before = await calendar();
    await expect(save({ id, ...edit, time: '11:00' })).rejects.toThrow(
      'can’t change partway through a cycle',
    );
    expect(await calendar()).toEqual(before);
  });

  describe('changes that leave past sessions alone stay in place', () => {
    it('saving without a change', async () => {
      const id = await create({ cancelled: ['2037-12-23'] });
      const before = await announced();
      expect(await save({ id, cancelled: ['2037-12-23'] })).toEqual([id]);
      expect(await announced()).toBe(before);
      expect(published()).toEqual([]);
    });

    it('an end date', async () => {
      const id = await create();
      expect(await save({ id, until: at('2037-12-23', '23:59') })).toEqual([id]);
      expect(await calendar()).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 09:00',
        '12-23 09:00',
      ]);
      expect(published()).toEqual(['class.schedule.ended']);
    });

    it('a class that hasn’t started, with its one-off changes', async () => {
      const edit = { start: '2037-12-16', cancelled: ['2037-12-23'] };
      const id = await create(edit);
      const before = await announced();
      expect(await save({ id, ...edit, time: '11:00' })).toEqual([id]);
      expect(await announced()).toBe(before);
      expect(await calendar('2037-12-31')).toEqual([
        '12-16 11:00',
        '12-23 11:00 cancelled',
        '12-30 11:00',
      ]);
    });

    it('an earlier first session', async () => {
      const id = await create();
      expect(await save({ id, start: '2037-11-25' })).toEqual([id]);
      expect(await calendar('2037-12-10')).toEqual([
        '11-25 09:00',
        '12-02 09:00',
        '12-09 09:00',
      ]);
    });
  });

  it('ends a class dated to end before today at today', async () => {
    const id = await create();
    expect(await save({ id, until: at('2037-12-04', '23:59') })).toEqual([]);
    expect(await calendar()).toEqual(['12-02 09:00', '12-09 09:00']);
    expect(published()).toEqual(['class.schedule.ended']);
  });

  it('restarts an ended class from its next session, not in the gap', async () => {
    const id = await create({ until: at('2037-12-02', '23:59') });
    await save({ id });
    expect(await calendar('2037-12-24')).toEqual([
      '12-02 09:00',
      '12-16 09:00',
      '12-23 09:00',
    ]);
  });

  it('says so when only past sessions would change', async () => {
    const id = await create();
    await expect(save({ id, start: '2037-12-09' })).rejects.toThrow(
      'already taken place',
    );
    expect(await calendar('2037-12-10')).toEqual(['12-02 09:00', '12-09 09:00']);
  });

  describe('taking a schedule off', () => {
    it('keeps the sessions already held', async () => {
      await create();
      await save();
      expect(await calendar()).toEqual(['12-02 09:00', '12-09 09:00']);
      expect(published()).toEqual(['class.schedule.ended']);
      // Nothing is left to end, so taking the finished schedule off removes it.
      await save();
      expect(await scheduleCount()).toBe(0);
    });

    it('removes one that hasn’t started', async () => {
      await create({ start: '2037-12-16' });
      await save();
      expect(await scheduleCount()).toBe(0);
    });
  });

  describe('a single session', () => {
    const single = { start: '2037-12-09', repeats: false };
    const attend = (id: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        await tx.$executeRaw`insert into public.class_session_completions (org_id, schedule_id, occurrence_key, profile_id, role, session_end_at, expires_at)
          values (${ids.org}::uuid, ${id}::uuid, ${at('2037-12-09', '09:00')}::timestamptz, ${ids.profile}::uuid, 'staff',
                  ${at('2037-12-09', '10:00')}::timestamptz, ${at('2037-12-12', '10:00')}::timestamptz)`;
      });

    it('moves when nobody attended it', async () => {
      const id = await create(single);
      expect(await save({ id, ...single, start: '2037-12-18' })).toEqual([id]);
      expect(await calendar()).toEqual(['12-18 09:00']);
    });

    it('stays when it has attendance, and the new time is added', async () => {
      const id = await create(single);
      await attend(id);
      const [newId] = await save({ id, ...single, start: '2037-12-18' });
      expect(newId).not.toBe(id);
      expect(await calendar()).toEqual(['12-09 09:00', '12-18 09:00']);
    });

    it('becomes the first of a weekly class and keeps its attendance', async () => {
      const id = await create(single);
      await attend(id);
      expect(await save({ id, start: '2037-12-09' })).toEqual([id]);
      expect(await calendar('2037-12-24')).toEqual([
        '12-09 09:00',
        '12-16 09:00',
        '12-23 09:00',
      ]);
    });
  });

  describe('a booked class', () => {
    const edit: Edit = {
      cancelled: ['2037-12-23'],
      moved: [{ date: '2037-12-30', to: '2037-12-31', time: '15:00' }],
    };
    let id: string;
    beforeEach(async () => {
      id = await create(edit);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
            subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind, confirmation_method, classroom_id, status)
          values (${randomUUID()}::uuid, ${ids.org}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid, ${randomUUID()}::uuid,
            ${randomUUID()}::uuid, ${randomUUID()}::uuid, 'lesson_credit', 'first_lesson', '2037-12-01', '{}', '{}', 'stripe', 'credit_payment', ${space}::uuid, 'active')`;
      });
    });
    afterEach(() =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        await tx.$executeRaw`delete from public.tutoring_enrollments where org_id = ${ids.org}::uuid`;
      }),
    );

    it.each<[string, Edit[]]>([
      ['a new time', [{ ...edit, time: '11:00' }]],
      ['an end date', [{ ...edit, until: at('2039-12-23', '23:59') }]],
      [
        'another cancelled lesson',
        [{ ...edit, cancelled: ['2037-12-16', '2037-12-23'] }],
      ],
      ['a restored lesson', [{ ...edit, cancelled: [] }]],
      [
        'a lesson moved elsewhere',
        [{ ...edit, moved: [{ date: '2037-12-30', to: '2037-12-31', time: '16:00' }] }],
      ],
    ])('refuses %s and changes nothing', async (_, edits) => {
      const before = await calendar();
      await expect(save(...edits.map((each) => ({ id, ...each })))).rejects.toMatchObject(
        {
          status: 409,
          response: { code: 'booked_series' },
        },
      );
      expect(await calendar()).toEqual(before);
    });

    it('refuses taking its schedule off', async () => {
      await expect(save()).rejects.toMatchObject({ status: 409 });
      expect(await scheduleCount()).toBe(1);
    });

    it('still saves with the same lessons', async () => {
      expect(await save({ id, ...edit })).toEqual([id]);
    });
  });
});
