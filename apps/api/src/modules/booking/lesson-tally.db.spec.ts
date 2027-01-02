/**
 * ADR-032 §4 against a real Postgres with the Supabase migrations applied: a
 * booked weekly class with a lesson that took place, one the tutor cancelled and
 * one the tutor moved, counted for the family, the tutor and staff. Opt in with a
 * disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest lesson-tally.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  confirmLesson,
  fixedOccurrences,
  minutesAfter,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { LessonTallyService } from './lesson-tally.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  ...jest.requireActual('@iconicedu/api/lib/auth/org-access'),
  requireOrgPermission: jest.fn(),
}));
const { requireOrgPermission } = jest.requireMock(
  '@iconicedu/api/lib/auth/org-access',
) as {
  requireOrgPermission: jest.Mock;
};

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

jest.mock('@iconicedu/api/lib/supabase/service', () => {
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
const at = (iso: string) => new Date(iso);
/** Tuesdays at 17:00 UTC in January: the weekly class. */
const WEEKLY = Array.from({ length: 31 }, (_, day) =>
  at(`${YEAR}-01-${String(day + 1).padStart(2, '0')}T17:00:00.000Z`),
).filter((date) => date.getUTCDay() === 2);
const [TOOK_PLACE, CANCELLED, MOVED] = WEEKLY as [Date, Date, Date];
/** After the third Tuesday's lesson. */
const NOW = minutesAfter(MOVED, 24 * 60);
const JANUARY = { from: `${YEAR}-01-01`, to: `${YEAR}-02-01` };

describeDb('lesson tally (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (service: LessonTallyService, tx: Tx, ids: ExistingClassroom) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: WEEKLY[0]! });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          await tx.$executeRaw`insert into public.class_schedule_recurrence
              (org_id, schedule_id, frequency, interval, timezone, raw_rrule, byminute, byhour, byday)
            values (${ids.org}::uuid, ${ids.schedule}::uuid, 'weekly', 1, 'UTC',
                    'FREQ=WEEKLY;BYMINUTE=0;BYHOUR=17;BYDAY=TU;WKST=MO',
                    array[0], array[17], array['TU']::public.rrule_byday[])`;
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
          const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
            where: { orgId: ids.org },
          });
          await confirmLesson(tx, ids, TOOK_PLACE);
          await tx.$executeRaw`
            insert into public.tutoring_lesson_changes
              (org_id, enrollment_id, schedule_id, occurrence_key, kind, cancellation,
               scheduled_start_at, scheduled_end_at, reason, operation_key, actor_account_id)
            values (${ids.org}::uuid, ${enrollment.id}::uuid, ${ids.schedule}::uuid,
                    ${CANCELLED}, 'cancellation', 'tutor', ${CANCELLED},
                    ${minutesAfter(CANCELLED, 60)}, 'Tutor is ill', 'tally-cancel-1',
                    ${ids.tutorAccount}::uuid)`;
          await tx.$executeRaw`
            insert into public.tutoring_lesson_changes
              (org_id, enrollment_id, schedule_id, occurrence_key, kind, moved_by,
               scheduled_start_at, scheduled_end_at, replacement_start_at, replacement_end_at,
               reason, operation_key, actor_account_id)
            values (${ids.org}::uuid, ${enrollment.id}::uuid, ${ids.schedule}::uuid,
                    ${MOVED}, 'makeup', 'tutor', ${MOVED}, ${minutesAfter(MOVED, 60)},
                    ${minutesAfter(MOVED, -60)}, ${MOVED}, 'Earlier suits better',
                    'tally-move-1', ${ids.tutorAccount}::uuid)`;
          const service = new LessonTallyService(scoped as unknown as PrismaService);
          // The cancelled lesson is off the calendar; the moved one is an hour earlier.
          service.listOccurrences = async (_org, scheduleIds, from, to) =>
            (await fixedOccurrences(WEEKLY)(_org, scheduleIds, from, to))
              .filter((row) => row.occurrenceKey.getTime() !== CANCELLED.getTime())
              .map((row) =>
                row.occurrenceKey.getTime() === MOVED.getTime()
                  ? { ...row, startAt: minutesAfter(MOVED, -60), endAt: MOVED }
                  : row,
              );
          service.now = () => NOW;
          await run(service, tx, ids);
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const expected = {
    planned: { regular: WEEKLY.length - 1, extraByFamily: 0, extraByStaff: 0 },
    moved: { byTutor: 1, byFamilyOrStaff: 0, late: 0 },
    cancelled: { familyOnTime: 0, familyLateCharged: 0, familyLateFree: 0, tutor: 1 },
    outcome: { tookPlace: 1, awaiting: 1, inReview: 0 },
  };

  it('counts the family’s own booking for a guardian', () =>
    inRollback(async (service, _tx, ids) => {
      const tally = await service.read(ids.guardianAuth, ids.org, JANUARY);
      expect(tally.classrooms).toHaveLength(1);
      expect(tally.classrooms[0]).toMatchObject({
        role: 'family',
        familyId: ids.family,
        title: 'Algebra with Sam',
        subject: 'Algebra',
        timezone: 'UTC',
        counts: expected,
      });
      expect(tally.total).toMatchObject(expected);
      const moved = tally.classrooms[0]!.lessons.find((lesson) =>
        lesson.buckets.includes('moved.byTutor'),
      );
      expect(moved).toMatchObject({
        startAt: minutesAfter(MOVED, -60).toISOString(),
        buckets: ['planned.regular', 'outcome.awaiting', 'moved.byTutor'],
      });
      expect(requireOrgPermission).not.toHaveBeenCalled();
    }));

  it('counts the same booking for its tutor', () =>
    inRollback(async (service, tx, ids) => {
      const tutorAuth = randomUUID();
      await tx.$executeRaw`insert into auth.users (id, email)
        values (${tutorAuth}::uuid, ${tutorAuth + '@example.invalid'})`;
      await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid,
          status = 'active'
        where id = ${ids.tutorAccount}::uuid`;
      const tally = await service.read(tutorAuth, ids.org, JANUARY);
      expect(tally.classrooms).toHaveLength(1);
      expect(tally.classrooms[0]).toMatchObject({ role: 'tutor', counts: expected });
    }));

  it('shows nothing to someone with no booking, and nothing from another academy', () =>
    inRollback(async (service, tx, ids) => {
      const other = await seedExistingClassroom(tx, { firstLessonAt: WEEKLY[0]! });
      await expect(
        service.read(other.guardianAuth, ids.org, JANUARY),
      ).resolves.toMatchObject({
        classrooms: [],
      });
      await expect(
        service.read(ids.guardianAuth, other.org, JANUARY),
      ).resolves.toMatchObject({
        classrooms: [],
      });
    }));

  it('lets staff count a tutor or a family only with the matching report', () =>
    inRollback(async (service, _tx, ids) => {
      requireOrgPermission.mockResolvedValue({
        permissions: ['reports.view', 'reports.tutors'],
      });
      const byTutor = await service.read('staff-auth', ids.org, {
        ...JANUARY,
        tutorProfileId: ids.tutor,
      });
      expect(byTutor.total).toMatchObject(expected);
      expect(byTutor.classrooms[0]!.role).toBe('staff');
      expect(requireOrgPermission).toHaveBeenCalledWith(
        'staff-auth',
        ids.org,
        'reports.view',
      );
      await expect(
        service.read('staff-auth', ids.org, { ...JANUARY, familyId: ids.family }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      requireOrgPermission.mockResolvedValue({
        permissions: ['reports.view', 'reports.people'],
      });
      const byFamily = await service.read('staff-auth', ids.org, {
        ...JANUARY,
        familyId: ids.family,
      });
      expect(byFamily.classrooms).toHaveLength(1);
      // A family filter never reaches another academy's booking.
      const elsewhere = await service.read('staff-auth', ids.org, {
        ...JANUARY,
        familyId: randomUUID(),
      });
      expect(elsewhere.classrooms).toEqual([]);
    }));

  it('refuses a backwards or overlong period', () =>
    inRollback(async (service, _tx, ids) => {
      await expect(
        service.read(ids.guardianAuth, ids.org, { from: JANUARY.to, to: JANUARY.from }),
      ).rejects.toThrow('Choose a period that starts before it ends.');
      await expect(
        service.read(ids.guardianAuth, ids.org, {
          from: `${YEAR}-01-01`,
          to: `${YEAR + 2}-01-01`,
        }),
      ).rejects.toThrow('Choose a period of a year or less.');
    }));
});
