/**
 * Tutor away periods and the tutor calendar against a real Postgres with the
 * Supabase migrations applied (TASK-037, TASK-038, TEST-029). Opt in with a
 * disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest tutor-away-periods.db
 *
 * With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY also pointing at the same
 * local stack, schedules are read through the Supabase API, so the tests that
 * need the away block to be read back as occupancy run; without them the
 * Supabase reads are stubbed and those tests are skipped.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { BookingConflictGuard } from './booking-conflict-guard';
import { BookingHoldsService } from './booking-holds.service';
import { BookingSlotsService } from './booking-slots.service';
import { ClassroomProvisioningService } from './classroom-provisioning.service';
import { TutorBookingService } from './tutor-booking.service';
import { addDays } from './tutor-calendar';

jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  evaluateApiBooleanFlag: jest.fn().mockResolvedValue(true),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jest.requireActual('@iconicedu/api/lib/supabase/service');
  }
  const empty = Promise.resolve({ data: [], error: null });
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'in', 'is', 'order'])
    chain[method] = () => chain;
  chain.returns = () => empty;
  chain.then = (resolve: (value: unknown) => unknown) => empty.then(resolve);
  return { createSupabaseServiceClient: () => chain };
});

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;
const withSupabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? it : it.skip;
const ALL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

// Some tests create a real classroom, which can take several seconds.
jest.setTimeout(30_000);

describeDb('tutor away periods (database)', () => {
  let prisma: PrismaClient;
  let slots: BookingSlotsService;
  let holds: BookingHoldsService;
  let tutorBooking: TutorBookingService;
  const ids = {
    org: randomUUID(),
    subject: randomUUID(),
    staffUser: randomUUID(),
    staff: randomUUID(),
    tutorUser: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    family: randomUUID(),
    guardianUser: randomUUID(),
    guardian: randomUUID(),
    guardianProfile: randomUUID(),
    child: randomUUID(),
    learner: randomUUID(),
  };
  const authUsers = [ids.staffUser, ids.tutorUser, ids.guardianUser];

  /** Two Mondays ahead, so every slot in the week is past the notice window. */
  function searchWeek() {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7 || 7) + 7);
    return date.toISOString().slice(0, 10);
  }

  async function search() {
    const result = await slots.search(ids.guardianUser, ids.org, {
      learnerProfileId: ids.learner,
      subjectId: ids.subject,
      weekStart: searchWeek(),
      displayTimezone: 'UTC',
    });
    if (result.status !== 'ready') throw new Error(`Search returned ${result.status}`);
    return result.slots;
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    const prismaService = prisma as unknown as PrismaService;
    const guard = new BookingConflictGuard(prismaService);
    slots = new BookingSlotsService(prismaService);
    holds = new BookingHoldsService(
      prismaService,
      new ClassroomProvisioningService(
        prismaService,
        new SchedulesService(undefined, guard),
      ),
    );
    tutorBooking = new TutorBookingService(prismaService, guard);
    const { org, subject, staff, tutor, tutorAccount } = ids;

    for (const user of authUsers)
      await prisma.$executeRaw`insert into auth.users (id) values (${user}::uuid)`;
    await prisma.$executeRaw`insert into public.orgs (id, name, slug) values (${org}::uuid, 'Away spec', ${'away-spec-' + org})`;
    await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status) values
      (${staff}::uuid, ${org}::uuid, ${ids.staffUser}::uuid, 'active'),
      (${tutorAccount}::uuid, ${org}::uuid, ${ids.tutorUser}::uuid, 'active'),
      (${ids.guardian}::uuid, ${org}::uuid, ${ids.guardianUser}::uuid, 'active'),
      (${ids.child}::uuid, ${org}::uuid, null, 'active')`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name, timezone)
      values (${tutor}::uuid, ${org}::uuid, ${tutorAccount}::uuid, 'educator', 'Tutor Spec', 'UTC')`;
    await prisma.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${tutor}::uuid, ${org}::uuid)`;
    await prisma.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject) values (${org}::uuid, ${tutor}::uuid, 'Algebra')`;
    await prisma.$executeRaw`insert into public.educator_profile_grade_levels (org_id, profile_id, grade_id) values (${org}::uuid, ${tutor}::uuid, 'grade-6')`;
    const availability = JSON.stringify(
      Object.fromEntries(
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, ALL_HOURS]),
      ),
    );
    await prisma.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
      values (${org}::uuid, ${tutor}::uuid, array['one-one'], ${availability}::jsonb)`;
    await prisma.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${subject}::uuid, ${org}::uuid, 'Algebra', 'algebra')`;
    await prisma.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${org}::uuid, 'Family')`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values (${ids.learner}::uuid, ${org}::uuid, ${ids.child}::uuid, 'child')`;
    await prisma.$executeRaw`insert into public.child_profiles (profile_id, org_id) values (${ids.learner}::uuid, ${org}::uuid)`;
    await prisma.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id) values (${org}::uuid, ${ids.learner}::uuid, 'grade-6')`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
      values (${ids.guardianProfile}::uuid, ${org}::uuid, ${ids.guardian}::uuid, 'guardian', 'Guardian')`;
    await prisma.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.child}::uuid, 'guardian')`;
    await prisma.orgBillingSetting.create({
      data: {
        orgId: org,
        effectiveFrom: new Date('2026-01-01'),
        currency: 'USD',
        billingTimezone: 'UTC',
        createdByAccountId: staff,
      },
    });
    await prisma.tutoringClassOffering.create({
      data: {
        orgId: org,
        subjectId: subject,
        effectiveFrom: new Date('2026-01-01'),
        durationMinutes: 60,
        baseMinutes: 60,
        bookingHorizonWeeks: 4,
        newClassNoticeDays: 0,
        defaultPaymentOption: 'pay_after',
        allowedFirstPurchases: ['first_lesson'],
        defaultFirstPurchase: 'first_lesson',
        createdByAccountId: staff,
      },
    });
    // Booked classrooms meet on the academy's default provider (Settings → Classrooms).
    await prisma.orgClassroomDefaults.create({
      data: { orgId: org, meetingProvider: 'zoom' },
    });
    await prisma.tutoringPricingSetting.createMany({
      data: [
        {
          orgId: org,
          kind: 'subject_rate',
          subjectId: subject,
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01'),
          amount: 4000,
          createdAt: new Date('2026-01-01'),
        },
        {
          orgId: org,
          kind: 'organization_margin',
          marginUnit: 'fixed',
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01'),
          amount: 500,
          createdAt: new Date('2026-01-01'),
        },
      ],
    });
  });

  afterAll(async () => {
    const org = ids.org;
    try {
      await prisma.$executeRaw`delete from public.tutor_away_periods where org_id = ${org}::uuid`;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`select set_config('app.allow_class_hard_delete', 'on', true)`;
        await tx.$executeRaw`delete from public.reminder_jobs where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.class_schedules where org_id = ${org}::uuid`;
      });
      await prisma.$executeRaw`delete from public.booking_occurrence_claims where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.booking_holds where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutoring_class_offerings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.org_billing_settings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutoring_pricing_settings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.family_links where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.child_profile_grade_level where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.child_profiles where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.profiles where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.accounts where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.profile_change_events where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.orgs where id = ${org}::uuid`;
      await prisma.$executeRaw`delete from auth.users where id = any(${authUsers}::uuid[])`;
    } finally {
      await prisma.$disconnect();
    }
  });

  it('refuses an away period over an active hold until the hold is released', async () => {
    const [slot] = await search();
    const hold = await holds.create(ids.guardianUser, ids.org, {
      operationKey: `away-spec-${randomUUID()}`,
      learnerProfileId: ids.learner,
      subjectId: ids.subject,
      tutorProfileId: slot!.tutor.profileId,
      firstLessonAt: slot!.lessons[0]!.startAt,
      recurrenceWeekday: slot!.recurrenceWeekday,
      recurrenceLocalTime: slot!.recurrenceLocalTime,
      recurrenceTimezone: slot!.recurrenceTimezone,
      quoteVersion: slot!.quoteVersion,
    });
    const day = slot!.lessons[0]!.startAt.slice(0, 10);
    const input = {
      allDay: true,
      startDate: day,
      endDate: day,
      reason: 'Family wedding',
    };

    const preview = await tutorBooking.previewAway(ids.tutorUser, ids.org, input);
    expect(preview.canSave).toBe(false);
    expect(preview.activeHolds).toEqual([
      { startAt: slot!.lessons[0]!.startAt, endAt: slot!.lessons[0]!.endAt },
    ]);
    await expect(tutorBooking.createAway(ids.tutorUser, ids.org, input)).rejects.toThrow(
      ConflictException,
    );

    await holds.release(ids.guardianUser, ids.org, hold.holdId);
    const created = await tutorBooking.createAway(ids.tutorUser, ids.org, input);
    expect(created).toMatchObject({ allDay: true, startDate: day, endDate: day });
    await tutorBooking.removeAway(ids.tutorUser, ids.org, created.id);
  });

  it('lets only one of a racing away period and booking hold claim the same time', async () => {
    const [slot] = await search();
    const day = slot!.lessons[0]!.startAt.slice(0, 10);
    const results = await Promise.allSettled([
      holds.create(ids.guardianUser, ids.org, {
        operationKey: `away-race-${randomUUID()}`,
        learnerProfileId: ids.learner,
        subjectId: ids.subject,
        tutorProfileId: slot!.tutor.profileId,
        firstLessonAt: slot!.lessons[0]!.startAt,
        recurrenceWeekday: slot!.recurrenceWeekday,
        recurrenceLocalTime: slot!.recurrenceLocalTime,
        recurrenceTimezone: slot!.recurrenceTimezone,
        quoteVersion: slot!.quoteVersion,
      }),
      tutorBooking.createAway(ids.tutorUser, ids.org, {
        allDay: true,
        startDate: day,
        endDate: day,
      }),
    ]);
    const [holdResult, awayResult] = results;
    if (awayResult.status === 'fulfilled' && holdResult.status === 'fulfilled') {
      // Without the Supabase API the hold writer cannot read the new block back.
      expect(process.env.SUPABASE_URL).toBeFalsy();
    } else {
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    }
    if (holdResult.status === 'fulfilled')
      await holds.release(ids.guardianUser, ids.org, holdResult.value.holdId);
    if (awayResult.status === 'fulfilled')
      await tutorBooking.removeAway(ids.tutorUser, ids.org, awayResult.value.id);
  });

  it('keeps the reason off the shared schedule row', async () => {
    const day = addDays(searchWeek(), 3);
    const created = await tutorBooking.createAway(ids.tutorUser, ids.org, {
      allDay: false,
      startDate: day,
      endDate: day,
      startTime: '09:00',
      endTime: '12:30',
      reason: 'Dentist appointment',
    });
    expect(created).toMatchObject({
      startAt: `${day}T09:00:00.000Z`,
      endAt: `${day}T12:30:00.000Z`,
      reason: 'Dentist appointment',
    });
    const [schedule] = await prisma.$queryRaw<
      Array<{
        title: string;
        description: string | null;
        source_kind: string;
        source_owner_user_id: string;
      }>
    >`
      select schedule.title, schedule.description, schedule.source_kind::text, schedule.source_owner_user_id::text
        from public.class_schedules schedule
        join public.tutor_away_periods away on away.schedule_id = schedule.id
       where away.id = ${created.id}::uuid
    `;
    expect(schedule).toEqual({
      title: 'Away',
      description: null,
      source_kind: 'availability_block',
      source_owner_user_id: ids.tutorUser,
    });
    const listed = await tutorBooking.listAway(ids.tutorUser, ids.org);
    expect(listed.periods.map((period) => period.id)).toContain(created.id);
    await tutorBooking.removeAway(ids.tutorUser, ids.org, created.id);
    const after = await tutorBooking.listAway(ids.tutorUser, ids.org);
    expect(after.periods.map((period) => period.id)).not.toContain(created.id);
  });

  withSupabase(
    'hides slots in an away period and shows it on the tutor calendar',
    async () => {
      const week = searchWeek();
      const before = await search();
      expect(before.some((slot) => slot.lessons[0]!.startAt.startsWith(week))).toBe(true);

      const created = await tutorBooking.createAway(ids.tutorUser, ids.org, {
        allDay: true,
        startDate: week,
        endDate: week,
      });
      try {
        const after = await search();
        // The block has no participants; it counts as busy because the tutor owns it.
        expect(after.some((slot) => slot.lessons[0]!.startAt.startsWith(week))).toBe(
          false,
        );

        const calendar = await tutorBooking.calendar(ids.tutorUser, ids.org, week);
        expect(calendar.busy).toContainEqual(
          expect.objectContaining({
            kind: 'away',
            awayPeriodId: created.id,
            title: null,
          }),
        );
        expect(calendar.busyHours.filter((cell) => cell.date === week)).toHaveLength(24);
      } finally {
        await tutorBooking.removeAway(ids.tutorUser, ids.org, created.id);
      }
      const restored = await search();
      expect(restored.some((slot) => slot.lessons[0]!.startAt.startsWith(week))).toBe(
        true,
      );
    },
  );

  it('saves weekly availability through the API', async () => {
    const result = await tutorBooking.saveAvailability(ids.tutorUser, ids.org, {
      Mon: [9, 10],
      Tue: [],
    });
    expect(result.availability.Mon).toEqual([9, 10]);
    const calendar = await tutorBooking.calendar(ids.tutorUser, ids.org, searchWeek());
    expect(calendar.availability.Mon).toEqual([9, 10]);
    expect(calendar.availability.Wed).toEqual([]);
    // Restore the all-hours grid other tests search against.
    await tutorBooking.saveAvailability(
      ids.tutorUser,
      ids.org,
      Object.fromEntries(
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, ALL_HOURS]),
      ),
    );
  });
});
