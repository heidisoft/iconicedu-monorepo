/**
 * The calendar's three edit and cancel choices against a real database: the real
 * service, SQL functions and triggers, read back the way the calendar reads them.
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local key> \
 *     pnpm --filter api exec jest series-edit.db
 *
 * Writes go through PostgREST and commit, so the organization is deleted afterwards.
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
import { SchedulesService } from './schedules.service';
import type { CancelSessionScope } from './dto';

jest.mock('@iconicedu/api/lib/supabase/session', () => ({
  createSupabaseSessionClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: mockIds.user } }, error: null }),
    },
  }),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(async () => ({})),
}));
jest.mock('@iconicedu/api/lib/activity-feed/activity-publisher', () => ({
  publishActivityEvent: jest.fn(async () => null),
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb =
  databaseUrl && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? describe
    : describe.skip;

const mockIds = {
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

describeDb('calendar series edits (database)', () => {
  let prisma: PrismaClient;
  let service: SchedulesService;
  let space: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    const { org, account, profile, user } = mockIds;
    await prisma.$executeRaw`insert into auth.users (id) values (${user}::uuid)`;
    await prisma.$executeRaw`insert into public.orgs (id, name, slug) values (${org}::uuid, 'Series edit spec', ${`series-edit-${org}`})`;
    await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id) values (${account}::uuid, ${org}::uuid, ${user}::uuid)`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values (${profile}::uuid, ${org}::uuid, ${account}::uuid, 'staff')`;
    await prisma.$executeRaw`update public.accounts set active_profile_id = ${profile}::uuid where id = ${account}::uuid`;
  });
  afterAll(async () => {
    // Deleting schedules queues reminder jobs and deleting profiles records changes,
    // so both go while the organization is still there.
    await prisma.$executeRaw`delete from public.class_schedules where org_id = ${mockIds.org}::uuid`;
    await prisma.$executeRaw`delete from public.accounts where org_id = ${mockIds.org}::uuid`;
    await prisma.$executeRaw`delete from public.profile_change_events where org_id = ${mockIds.org}::uuid`;
    await prisma.$executeRaw`delete from public.orgs where id = ${mockIds.org}::uuid`;
    await prisma.$executeRaw`delete from auth.users where id = ${mockIds.user}::uuid`;
    await prisma.$disconnect();
  });
  beforeEach(() => {
    service = new SchedulesService();
    service.now = () => NOW;
  });

  async function weekly({
    start = '2037-12-02',
    interval = 1,
    until = null as string | null,
    count = null as number | null,
  } = {}) {
    const id = randomUUID();
    space = randomUUID();
    await prisma.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title) values (${space}::uuid, ${mockIds.org}::uuid, 'one_on_one', 'Algebra')`;
    await prisma.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, timezone, visibility, source_kind, source_learning_space_id)
      values (${id}::uuid, ${mockIds.org}::uuid, 'Algebra', ${at(start, '09:00')}::timestamptz, ${at(start, '10:00')}::timestamptz, ${NY}, 'class-members', 'class_session', ${space}::uuid)`;
    await prisma.$executeRaw`insert into public.class_schedule_recurrence (id, org_id, schedule_id, frequency, interval, until, count, timezone, byday)
      values (${randomUUID()}::uuid, ${mockIds.org}::uuid, ${id}::uuid, 'weekly', ${interval}::int, ${until}::timestamptz, ${count}::int, ${NY}, array['WE']::public.rrule_byday[])`;
    return id;
  }

  /** What the calendar shows for the classroom, in `timezone`: "12-16 09:00", with marks. */
  async function calendar(timezone = NY, to = '2038-01-07') {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.class_schedules
       where source_learning_space_id = ${space}::uuid and deleted_at is null`;
    if (!rows.length) return [];
    const schedules = await buildClassSchedulesByIds(
      createSupabaseServiceClient() as never,
      mockIds.org,
      rows.map((row) => row.id),
      { strict: true },
    );
    return expandRecurringEvents(
      schedules,
      new Date('2037-11-25T12:00:00Z'),
      new Date(`${to}T12:00:00Z`),
      'UTC',
    )
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .map(
        (event) =>
          `${getLocalDate(event.startAt, timezone)!.slice(5)} ${getLocalTime(event.startAt, timezone)}` +
          (event.status === 'scheduled' ? '' : ` ${event.status}`),
      );
  }
  const announced = async () =>
    (
      await prisma.$queryRaw<Array<{ kind: string }>>`
        select event_kind as kind from public.event_outbox
         where org_id = ${mockIds.org}::uuid and event_kind in ('session_cancel', 'session_reschedule')
           and created_at > now() - interval '1 hour'`
    ).length;

  const cancel = (
    scheduleId: string,
    date: string,
    scope: CancelSessionScope = 'occurrence',
  ) =>
    service.cancelUnbookedSession('token', {
      orgId: mockIds.org,
      scheduleId,
      occurrenceKey: at(date, '09:00'),
      reason: null,
      suppressNotifications: false,
      scope,
    });
  const target = (scheduleId: string, date: string) => ({
    orgId: mockIds.org,
    scheduleId,
    occurrenceKey: at(date, '09:00'),
    reason: null,
    suppressNotifications: false,
    confirmDropFutureOverrides: false,
  });
  type To = { date: string; time?: string; day?: string; timezone?: string };
  const times = ({ date, time = '09:00', timezone = NY }: To) => {
    const startAt = at(date, time, timezone);
    return {
      startAt,
      endAt: new Date(Date.parse(startAt) + 3_600_000).toISOString(),
    };
  };
  const moveOne = (id: string, date: string, to: To) =>
    service.rescheduleFromCalendar('token', {
      ...target(id, date),
      ...times(to),
      timezone: NY,
      scope: 'occurrence',
      byWeekday: null,
    });
  const moveAll = (id: string, date: string, to: To, confirm = false) =>
    service.rescheduleFromCalendar('token', {
      ...target(id, date),
      ...times(to),
      timezone: to.timezone ?? NY,
      scope: 'all',
      byWeekday: [to.day ?? 'WE'],
      confirmDropFutureOverrides: confirm,
    });
  const moveFollowing = (id: string, date: string, to: To, confirm = false) => {
    const { startAt, endAt } = times(to);
    return service.splitFromCalendar('token', {
      ...target(id, date),
      newStartAt: startAt,
      newEndAt: endAt,
      timezone: to.timezone ?? NY,
      byWeekday: [to.day ?? 'WE'],
      confirmDropFutureOverrides: confirm,
    });
  };

  describe('this event', () => {
    it('moves one session, and moving it back leaves an ordinary session', async () => {
      const id = await weekly();
      await moveOne(id, '2037-12-16', { date: '2037-12-18', time: '15:00' });
      expect(await calendar(NY, '2037-12-24')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-18 15:00 rescheduled',
        '12-23 09:00',
      ]);
      await moveOne(id, '2037-12-16', { date: '2037-12-16' });
      expect(await calendar(NY, '2037-12-24')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 09:00',
        '12-23 09:00',
      ]);
    });

    it('cancels one session', async () => {
      const id = await weekly();
      await cancel(id, '2037-12-16');
      expect(await calendar(NY, '2037-12-24')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 09:00 cancelled',
        '12-23 09:00',
      ]);
    });
  });

  describe('this and following events', () => {
    it('moves to another day and leaves earlier sessions alone', async () => {
      const id = await weekly();
      await moveFollowing(id, '2037-12-23', {
        date: '2037-12-24',
        time: '11:00',
        day: 'TH',
      });
      expect(await calendar()).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 09:00',
        '12-24 11:00',
        '12-31 11:00',
        '01-07 11:00',
      ]);
    });

    it('moves to an earlier day of the same week', async () => {
      const id = await weekly();
      await moveFollowing(id, '2037-12-23', { date: '2037-12-21', day: 'MO' });
      expect(await calendar(NY, '2038-01-04')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 09:00',
        '12-21 09:00',
        '12-28 09:00',
        '01-04 09:00',
      ]);
    });

    it('refuses a day before an earlier session, and a time that has passed', async () => {
      const id = await weekly();
      const before = await calendar();
      await expect(
        moveFollowing(id, '2037-12-30', { date: '2037-12-22', day: 'TU' }),
      ).rejects.toThrow(/earlier session/);
      await expect(
        moveFollowing(id, '2037-12-16', { date: '2037-12-14', day: 'MO' }),
      ).rejects.toThrow(/already passed/);
      await expect(
        moveFollowing(id, '2037-12-09', { date: '2037-12-17', day: 'TH' }),
      ).rejects.toThrow(/already started/);
      expect(await calendar()).toEqual(before);
    });

    it('keeps cancelled and moved sessions on a time change, without announcing them again', async () => {
      const id = await weekly();
      await cancel(id, '2037-12-23');
      await moveOne(id, '2037-12-30', { date: '2037-12-31', time: '16:00' });
      const before = await announced();
      await moveFollowing(id, '2037-12-16', { date: '2037-12-16', time: '10:00' });
      expect(await calendar()).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 10:00',
        '12-23 10:00 cancelled',
        '12-31 16:00 rescheduled',
        '01-06 10:00',
      ]);
      expect(await announced()).toBe(before);
    });

    it('asks before a new day drops cancelled and moved sessions', async () => {
      const id = await weekly();
      await cancel(id, '2037-12-23');
      await moveOne(id, '2037-12-30', { date: '2037-12-31' });
      const to = { date: '2037-12-17', day: 'TH' };
      await expect(moveFollowing(id, '2037-12-16', to)).resolves.toEqual({
        requiresConfirmation: true,
        futureOverrideCount: 1,
        futureExceptionCount: 1,
      });
      await moveFollowing(id, '2037-12-16', to, true);
      expect(await calendar(NY, '2037-12-31')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-17 09:00',
        '12-24 09:00',
        '12-31 09:00',
      ]);
    });

    it('moves the series in place from its first session', async () => {
      const id = await weekly({ start: '2037-12-16' });
      await expect(
        moveFollowing(id, '2037-12-16', { date: '2037-12-18', day: 'FR' }),
      ).resolves.toMatchObject({ newScheduleId: id });
      expect(await calendar(NY, '2037-12-26')).toEqual(['12-18 09:00', '12-25 09:00']);
    });

    it('keeps a fortnightly series fortnightly', async () => {
      const id = await weekly({ interval: 2 }); // Dec 2, 16, 30
      await moveFollowing(id, '2037-12-30', { date: '2037-12-28', day: 'MO' });
      expect(await calendar(NY, '2038-01-26')).toEqual([
        '12-02 09:00',
        '12-16 09:00',
        '12-28 09:00',
        '01-11 09:00',
        '01-25 09:00',
      ]);
    });

    it('keeps the number of sessions of a series limited by count', async () => {
      const id = await weekly({ count: 4 }); // Dec 2, 9, 16, 23
      await moveFollowing(id, '2037-12-16', { date: '2037-12-17', day: 'TH' });
      expect(await calendar()).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-17 09:00',
        '12-24 09:00',
      ]);
    });

    it('cancels from a session on', async () => {
      const id = await weekly();
      await cancel(id, '2037-12-30');
      await cancel(id, '2037-12-23', 'thisAndFollowing');
      expect(await calendar()).toEqual(['12-02 09:00', '12-09 09:00', '12-16 09:00']);
    });
  });

  describe('all events', () => {
    it('moves every coming session and leaves past ones at their time', async () => {
      const id = await weekly();
      // Edited on Dec 30: the sessions before it move as well.
      await moveAll(id, '2037-12-30', { date: '2037-12-31', time: '11:00', day: 'TH' });
      expect(await calendar()).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-17 11:00',
        '12-24 11:00',
        '12-31 11:00',
        '01-07 11:00',
      ]);
    });

    it('starts next week when this week’s new day is gone', async () => {
      const id = await weekly();
      await moveAll(id, '2037-12-16', { date: '2037-12-14', day: 'MO' });
      expect(await calendar(NY, '2037-12-28')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-21 09:00',
        '12-28 09:00',
      ]);
    });

    it('keeps a fortnightly series in its own weeks', async () => {
      const id = await weekly({ interval: 2 }); // Dec 2, 16, 30
      await moveAll(id, '2037-12-30', { date: '2037-12-29', day: 'TU', time: '11:00' });
      expect(await calendar(NY, '2038-01-12')).toEqual([
        '12-02 09:00',
        '12-15 11:00',
        '12-29 11:00',
        '01-12 11:00',
      ]);
    });

    it('keeps a cancelled session cancelled on a time change', async () => {
      const id = await weekly({ start: '2037-12-16' });
      await cancel(id, '2037-12-23');
      await moveAll(id, '2037-12-16', { date: '2037-12-16', time: '17:00' });
      expect(await calendar(NY, '2037-12-31')).toEqual([
        '12-16 17:00',
        '12-23 17:00 cancelled',
        '12-30 17:00',
      ]);
    });

    it('changes timezone without moving past sessions', async () => {
      const id = await weekly();
      await moveAll(id, '2037-12-16', {
        date: '2037-12-16',
        time: '09:00',
        timezone: 'America/Los_Angeles',
      });
      expect(await calendar(NY, '2037-12-24')).toEqual([
        '12-02 09:00',
        '12-09 09:00',
        '12-16 12:00',
        '12-23 12:00',
      ]);
    });

    it('cancels every coming session and keeps the past ones', async () => {
      const id = await weekly();
      await cancel(id, '2037-12-30', 'all');
      expect(await calendar()).toEqual(['12-02 09:00', '12-09 09:00']);
    });

    it('takes a series that has not started off the calendar', async () => {
      const id = await weekly({ start: '2037-12-16' });
      await cancel(id, '2037-12-30', 'all');
      expect(await calendar()).toEqual([]);
    });

    it('says so when the series is over', async () => {
      const id = await weekly({ until: at('2037-12-10', '23:59') });
      await expect(cancel(id, '2037-12-09', 'all')).rejects.toThrow(
        /no sessions to come/,
      );
    });
  });
});
