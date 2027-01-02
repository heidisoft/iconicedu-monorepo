/**
 * ADR-025 against a real Postgres with the Supabase migrations applied: a
 * lesson-credit family books one-off extra lessons on their weekly class. Opt
 * in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest extra-lessons.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import {
  fixedOccurrences,
  ledgerInvariants,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { readBalances } from '../billing/credit-ledger.repository';
import { readMonthlyProgress } from '../billing/monthly-offers.reader';
import { ExtraLessonsService } from './extra-lessons.service';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

// Calendar occupancy is read through Supabase; without it the calendar reads as empty.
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

const YEAR = new Date().getUTCFullYear() + 1;
const PREV = YEAR - 1;
const at = (iso: string) => new Date(iso);
/** Tuesdays at 17:00 UTC: the weekly class. */
const WEEKLY = Array.from({ length: 31 }, (_, day) =>
  at(`${YEAR}-01-${String(day + 1).padStart(2, '0')}T17:00:00.000Z`),
).filter((date) => date.getUTCDay() === 2);
/** Monday 4 January, noon UTC. */
const NOW = at(`${YEAR}-01-04T12:00:00.000Z`);
const THURSDAY = `${YEAR}-01-07T10:00:00.000Z`;
const FRIDAY = `${YEAR}-01-08T10:00:00.000Z`;

describeDb('one-off extra lessons (database)', () => {
  let prisma: PrismaClient;
  const reminders = {
    reconcileAllSchedulesForLearningSpace: jest.fn().mockResolvedValue({}),
  };

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (service: ExtraLessonsService, tx: Tx, ids: ExistingClassroom) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: WEEKLY[0]! });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          // The classroom's weekly rule, and the tutor's hours: 10:00 UTC every day.
          await tx.$executeRaw`insert into public.class_schedule_recurrence
              (org_id, schedule_id, frequency, interval, timezone, raw_rrule, byminute, byhour, byday)
            values (${ids.org}::uuid, ${ids.schedule}::uuid, 'weekly', 1, 'UTC',
                    'FREQ=WEEKLY;BYMINUTE=0;BYHOUR=17;BYDAY=TU;WKST=MO',
                    array[0], array[17], array['TU']::public.rrule_byday[])`;
          await tx.$executeRaw`insert into public.class_schedule_participants
              (org_id, schedule_id, profile_id, role)
            values (${ids.org}::uuid, ${ids.schedule}::uuid, ${ids.tutor}::uuid, 'educator'),
                   (${ids.org}::uuid, ${ids.schedule}::uuid, ${ids.learner}::uuid, 'child')`;
          await tx.$executeRaw`update public.profiles set timezone = 'UTC'
            where org_id = ${ids.org}::uuid and id = ${ids.tutor}::uuid`;
          const hours = JSON.stringify(
            Object.fromEntries(
              ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, [10]]),
            ),
          );
          await tx.$executeRaw`insert into public.educator_availabilities
              (org_id, profile_id, class_types, availability)
            values (${ids.org}::uuid, ${ids.tutor}::uuid, array['one-one'], ${hours}::jsonb)`;
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(fixedOccurrences(WEEKLY));
          await activation.activate('auth', ids.org, ids.classroom, {
            billingFamilyId: ids.family,
            billingStartDate: `${YEAR}-01-01`,
            legacyCollectionClosed: true,
            reason: 'Moving the family off the legacy payment link',
            paymentOption: 'lesson_credit',
            openingCreditMinor: 6000,
            openingCreditReference: 'legacy-balance',
          });
          const service = new ExtraLessonsService(
            scoped as unknown as PrismaService,
            reminders as unknown as ReminderReconcileService,
          );
          service.now = () => NOW;
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  async function enrollmentOf(tx: Tx, ids: ExistingClassroom) {
    return tx.tutoringEnrollment.findFirstOrThrow({ where: { orgId: ids.org } });
  }

  it('offers the tutor’s hours, books one on credit, and a retry books nothing more', () =>
    inRollback(async (service, tx, ids) => {
      const enrollment = await enrollmentOf(tx, ids);
      const options = await service.options(
        ids.guardianAuth,
        ids.org,
        ids.family,
        enrollment.id,
      );
      expect(options).toMatchObject({
        unavailable: null,
        durationMinutes: 60,
        paymentOption: 'lesson_credit',
      });
      // From the 24-hour notice (10:00 on Wednesday 6 January) to four weeks out.
      expect(options.options[0]).toEqual({
        startAt: `${YEAR}-01-06T10:00:00.000Z`,
        endAt: `${YEAR}-01-06T11:00:00.000Z`,
      });
      expect(options.options).toHaveLength(27);

      const booked = await service.book(
        ids.guardianAuth,
        ids.org,
        ids.family,
        enrollment.id,
        {
          startAt: THURSDAY,
          operationKey: 'extra-lesson-1',
        },
      );
      expect(booked).toMatchObject({
        startAt: THURSDAY,
        endAt: `${YEAR}-01-07T11:00:00.000Z`,
        paymentOption: 'lesson_credit',
        reservedMinor: 4500,
        toPayMinor: 0,
      });
      const extra = await tx.tutoringExtraLesson.findUniqueOrThrow({
        where: { id: booked.extraLessonId },
      });
      // One more lesson on the classroom calendar: a weekly rule that runs once.
      const [schedule] = await tx.$queryRaw<
        Array<{ sourceKind: string; classroomId: string; count: number; title: string }>
      >`
        select schedule.source_kind as "sourceKind",
               schedule.source_learning_space_id::text as "classroomId",
               recurrence.count, schedule.title
          from public.class_schedules schedule
          join public.class_schedule_recurrence recurrence on recurrence.schedule_id = schedule.id
         where schedule.id = ${extra.scheduleId}::uuid
      `;
      expect(schedule).toEqual({
        sourceKind: 'class_session',
        classroomId: ids.classroom,
        count: 1,
        title: 'Algebra',
      });
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 1500,
        paid_reserved: 4500,
      });
      const notices = await tx.$queryRaw<Array<{ verb: string; lessonAt: string }>>`
        select payload ->> 'verb' as verb, payload ->> 'lessonAt' as "lessonAt"
          from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key = ${`billing_notice:extra_lesson:${extra.id}`}
      `;
      expect(notices).toEqual([
        {
          verb: 'billing.extra_lesson.booked',
          lessonAt: expect.stringContaining('7 Jan'),
        },
      ]);
      expect(reminders.reconcileAllSchedulesForLearningSpace).toHaveBeenCalledWith(
        ids.org,
        ids.classroom,
      );

      // A retry returns the same lesson; the time is no longer offered.
      await expect(
        service.book(ids.guardianAuth, ids.org, ids.family, enrollment.id, {
          startAt: THURSDAY,
          operationKey: 'extra-lesson-1',
        }),
      ).resolves.toMatchObject({ extraLessonId: booked.extraLessonId });
      // The tutor and learner are on it, so it blocks their time like any lesson.
      const participants = await tx.$queryRaw<Array<{ profileId: string }>>`
        select profile_id::text as "profileId" from public.class_schedule_participants
         where schedule_id = ${extra.scheduleId}::uuid order by role
      `;
      expect(participants.map((row) => row.profileId).sort()).toEqual(
        [ids.tutor, ids.learner].sort(),
      );
      expect(await ledgerInvariants(tx, account.id)).toEqual({
        unbalanced: [],
        negative: [],
        overAllocated: [],
      });
    }));

  it('leaves a lesson credit can’t cover to the top-up, and counts it for the monthly saving', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`insert into public.tutoring_automatic_offers
          (org_id, offer_type, scope, enabled, min_count, basis_points, label, effective_from, created_by_account_id)
        values (${ids.org}::uuid, 'monthly_lessons', 'organization', true, 6, 1000,
                'Monthly lessons saving', ${`${PREV}-12-01`}::date, ${ids.staff}::uuid)`;
      const enrollment = await enrollmentOf(tx, ids);
      const before = await service.options(
        ids.guardianAuth,
        ids.org,
        ids.family,
        enrollment.id,
      );
      expect(before.monthlyOffer).toMatchObject({ minCount: 6, expected: WEEKLY.length });

      await service.book(ids.guardianAuth, ids.org, ids.family, enrollment.id, {
        startAt: THURSDAY,
        operationKey: 'extra-lesson-1',
      });
      await expect(
        service.book(ids.guardianAuth, ids.org, ids.family, enrollment.id, {
          startAt: FRIDAY,
          operationKey: 'extra-lesson-2',
        }),
      ).resolves.toMatchObject({ reservedMinor: 0, toPayMinor: 4500 });

      const progress = await readMonthlyProgress(
        scopedClient(tx) as unknown as PrismaClient,
        {
          orgId: ids.org,
          learnerProfileIds: [ids.learner],
          today: `${YEAR}-01-04`,
          now: NOW,
        },
      );
      expect(progress.get(ids.learner)?.expected).toBe(WEEKLY.length + 2);
    }));

  it('lets staff book sooner, with a reason, and tells the family and the tutor', () =>
    inRollback(async (service, tx, ids) => {
      const enrollment = await enrollmentOf(tx, ids);
      const family = await service.options(
        ids.guardianAuth,
        ids.org,
        ids.family,
        enrollment.id,
      );
      const staff = await service.staffOptions('staff-auth', ids.org, enrollment.id);
      expect(requireBillingStaff).toHaveBeenCalledWith(
        'staff-auth',
        ids.org,
        'billing.operate',
      );
      // Staff skip the family's notice: tomorrow's 10:00 is offered too.
      const TUESDAY_MORNING = `${YEAR}-01-05T10:00:00.000Z`;
      expect(staff.options[0]?.startAt).toBe(TUESDAY_MORNING);
      expect(staff.options).toHaveLength(family.options.length + 1);

      const booked = await service.staffBook('staff-auth', ids.org, enrollment.id, {
        startAt: TUESDAY_MORNING,
        operationKey: 'staff-extra-lesson-1',
        reason: 'Test prep agreed with the tutor',
      });
      expect(booked).toMatchObject({ reservedMinor: 4500, toPayMinor: 0 });
      const extra = await tx.tutoringExtraLesson.findUniqueOrThrow({
        where: { id: booked.extraLessonId },
      });
      expect(extra).toMatchObject({ bookedBy: 'staff', bookedByAccountId: ids.staff });
      const audit = await billingAudit(tx).findFirstOrThrow({
        where: { orgId: ids.org, action: 'extra_lesson_booked' },
      });
      expect(audit).toMatchObject({
        actorKind: 'staff',
        actorId: ids.staff,
        reason: 'Test prep agreed with the tutor',
      });
      const notices = await tx.$queryRaw<
        Array<{ verb: string; bookedBy: string; recipients: number }>
      >`
        select payload ->> 'verb' as verb, payload ->> 'bookedBy' as "bookedBy",
               jsonb_array_length(payload -> 'recipientProfileIds')::int as recipients
          from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like ${`billing_notice:extra_lesson%${extra.id}`}
         order by verb
      `;
      expect(notices).toEqual([
        { verb: 'billing.extra_lesson.added', bookedBy: 'staff', recipients: 1 },
        { verb: 'billing.extra_lesson.booked', bookedBy: 'staff', recipients: 1 },
      ]);

      // A family-booked key can't be replayed by staff, and the reverse.
      await expect(
        service.book(ids.guardianAuth, ids.org, ids.family, enrollment.id, {
          startAt: TUESDAY_MORNING,
          operationKey: 'staff-extra-lesson-1',
        }),
      ).rejects.toThrow('That operation key belongs to another booking.');
    }));

  it('offers no times inside a scheduled pause, until a resume ends it early', () =>
    inRollback(async (service, tx, ids) => {
      const enrollment = await enrollmentOf(tx, ids);
      // A resume is recorded after its pause; the test runs in one transaction, so say when.
      const change = (
        kind: string,
        from: string,
        resumeOn: string | null,
        minutes: number,
      ) =>
        tx.$executeRaw`insert into public.tutoring_enrollment_changes
            (org_id, enrollment_id, kind, effective_from, resume_on, reason, actor_account_id,
             operation_key, created_at)
          values (${ids.org}::uuid, ${enrollment.id}::uuid, ${kind}, ${from}::date,
                  ${resumeOn}::date, 'Family holiday', ${ids.staff}::uuid,
                  ${`${kind}-change-${minutes}`}, now() + make_interval(mins => ${minutes}))`;
      const days = async () =>
        (await service.staffOptions('staff-auth', ids.org, enrollment.id)).options.map(
          (option) => option.startAt.slice(5, 10),
        );

      // Paused from Wednesday 6th, lessons resume on Sunday 10th.
      await change('pause', `${YEAR}-01-06`, `${YEAR}-01-10`, 0);
      expect((await days()).slice(0, 3)).toEqual(['01-05', '01-10', '01-11']);
      await expect(
        service.staffBook('staff-auth', ids.org, enrollment.id, {
          startAt: THURSDAY,
          operationKey: 'staff-extra-paused',
          reason: 'Inside the pause',
        }),
      ).rejects.toThrow('This time is no longer available. Choose another.');

      // Resumed early from Friday 8th: Friday and Saturday come back.
      await change('resume', `${YEAR}-01-08`, null, 1);
      expect((await days()).slice(0, 4)).toEqual(['01-05', '01-08', '01-09', '01-10']);
    }));

  it('says lessons are paused when a pause covers every open time', () =>
    inRollback(async (service, tx, ids) => {
      const enrollment = await enrollmentOf(tx, ids);
      await tx.$executeRaw`insert into public.tutoring_enrollment_changes
          (org_id, enrollment_id, kind, effective_from, resume_on, reason, actor_account_id, operation_key)
        values (${ids.org}::uuid, ${enrollment.id}::uuid, 'pause', ${`${YEAR}-01-04`}::date,
                ${`${YEAR}-03-01`}::date, 'Family holiday', ${ids.staff}::uuid, 'pause-long-holiday')`;
      await expect(
        service.options(ids.guardianAuth, ids.org, ids.family, enrollment.id),
      ).resolves.toMatchObject({ unavailable: 'paused', options: [] });
    }));

  it('refuses a guardian of another family', () =>
    inRollback(async (service, tx, ids) => {
      const enrollment = await enrollmentOf(tx, ids);
      await expect(
        service.options(ids.guardianAuth, ids.org, ids.org, enrollment.id),
      ).rejects.toThrow('Billing permission required');
    }));
});
