/**
 * TASK-041 activation against a real Postgres with the Supabase migrations
 * applied: an existing classroom is enrolled in monthly billing, legacy
 * credit carries over as paid credit, and the shadow projection prices a
 * month from the classroom's schedule. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest classroom-activation.db
 *
 * Each test runs in one transaction that is rolled back after the deferred
 * ledger invariants are forced to run. The schedule expansion is a fake.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { readBalances } from '@iconicedu/api/modules/billing/credit-ledger.repository';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  ClassroomActivationService,
  type ClassroomActivationInput,
} from './classroom-activation.service';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

/** Next January, so the proposed start date is always in the future. */
const YEAR = new Date().getUTCFullYear() + 1;
/** Four Tuesdays, from the first one after New Year's Day. */
const JANUARY = [0, 7, 14, 21].map((days) => {
  const newYear = new Date(`${YEAR}-01-01T17:00:00.000Z`);
  const untilTuesday = (2 - newYear.getUTCDay() + 7) % 7 || 7;
  return new Date(newYear.getTime() + (untilTuesday + days) * 86_400_000);
});
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

type Fixture = Awaited<ReturnType<typeof seed>>;

describeDb('classroom activation (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (
      service: ClassroomActivationService,
      tx: Prisma.TransactionClient,
      ids: Fixture,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seed(tx);
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          requireBillingStaff.mockResolvedValue(ids.staff);
          const service = new ClassroomActivationService(scoped);
          service.useOccurrenceLister(async (_org, scheduleIds, from, to) =>
            JANUARY.filter((start) => start >= from && start < to).map((start) => ({
              scheduleId: scheduleIds[0]!,
              occurrenceKey: start,
              startAt: start,
              endAt: minutesAfter(start, 60),
            })),
          );
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const input = (
    ids: Fixture,
    overrides: Partial<ClassroomActivationInput> = {},
  ): ClassroomActivationInput => ({
    billingFamilyId: ids.family,
    billingStartDate: `${YEAR}-01-01`,
    legacyCollectionClosed: true,
    reason: 'Moving the family off the legacy payment link',
    ...overrides,
  });

  it('projects a month of lessons at the rates in effect without writing anything', () =>
    inRollback(async (service, tx, ids) => {
      const projection = await service.projection('staff-user', ids.org, ids.classroom, {
        month: `${YEAR}-01`,
      });
      expect(projection).toMatchObject({
        currency: 'USD',
        paymentOption: 'lesson_credit',
        unpricedLessons: 0,
        totalMinor: 4 * 4500,
        issues: [],
      });
      expect(projection.lessons).toHaveLength(4);
      await expect(
        tx.tutoringEnrollment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);
    }));

  it('enrolls the classroom, carries legacy credit over as paid credit, and refuses a repeat', () =>
    inRollback(async (service, tx, ids) => {
      const result = await service.activate(
        'staff-user',
        ids.org,
        ids.classroom,
        input(ids, { openingCreditMinor: 9000, openingCreditReference: 'legacy-inv-42' }),
      );
      expect(result).toMatchObject({
        learningSpaceId: ids.classroom,
        paymentOption: 'lesson_credit',
        billingStartDate: `${YEAR}-01-01`,
        openingCreditMinor: 9000,
      });

      const enrollment = await tx.tutoringEnrollment.findUniqueOrThrow({
        where: { id: result.enrollmentId },
      });
      expect(enrollment).toMatchObject({
        classroomId: ids.classroom,
        learnerProfileId: ids.learner,
        tutorProfileId: ids.tutor,
        billingFamilyId: ids.family,
        confirmationMethod: 'staff_activation',
        provisioningStatus: 'provisioned',
        firstPurchase: 'first_lesson',
      });
      const hold = await tx.bookingHold.findUniqueOrThrow({
        where: { id: enrollment.holdId },
      });
      expect(hold).toMatchObject({
        operationKey: `activation:${ids.classroom}:${ids.learner}`,
        status: 'confirmed',
        weekday: 'TU',
        tutorLocalTime: '17:00',
      });

      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      const balances = await readBalances(tx, account.id);
      expect(balances.paid_available).toBe(9000);
      await expect(
        billingAudit(tx).count({
          where: { orgId: ids.org, action: 'classroom_billing_activated' },
        }),
      ).resolves.toBe(1);

      await expect(
        service.activate('staff-user', ids.org, ids.classroom, input(ids)),
      ).rejects.toMatchObject({ status: 404 });
    }));

  it('starts each student of a group class on their own (ADR-042 §4)', () =>
    inRollback(async (service, tx, ids) => {
      const second = await addStudent(tx, ids);
      const { classrooms } = await service.dryRun('staff-user', ids.org);
      expect(classrooms).toHaveLength(2);
      expect(classrooms.every((row) => row.group && row.ready)).toBe(true);
      await expect(
        service.activate('staff-user', ids.org, ids.classroom, input(ids)),
      ).rejects.toMatchObject({ status: 400 });
      await service.activate(
        'staff-user',
        ids.org,
        ids.classroom,
        input(ids, { learnerProfileId: ids.learner }),
      );

      const left = (await service.dryRun('staff-user', ids.org)).classrooms;
      expect(left).toEqual([
        expect.objectContaining({
          learnerProfileId: second.learner,
          // Their half of the tutor's 40.00 a lesson.
          lessonPrice: expect.objectContaining({ tutorPayMinor: 2000 }),
        }),
      ]);
      await service.activate(
        'staff-user',
        ids.org,
        ids.classroom,
        input(ids, { learnerProfileId: second.learner, billingFamilyId: second.family }),
      );
      await expect(service.dryRun('staff-user', ids.org)).resolves.toMatchObject({
        classrooms: [],
      });
      await expect(
        tx.tutoringEnrollment.count({ where: { classroomId: ids.classroom } }),
      ).resolves.toBe(2);
    }));

  it('refuses activation while legacy collection is open or without a pay-after payer', () =>
    inRollback(async (service, tx, ids) => {
      await expect(
        service.activate(
          'staff-user',
          ids.org,
          ids.classroom,
          input(ids, { legacyCollectionClosed: false }),
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.activate(
          'staff-user',
          ids.org,
          ids.classroom,
          input(ids, { paymentOption: 'pay_after', termsVersion: 'terms-v1' }),
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        service.activate(
          'staff-user',
          ids.org,
          ids.classroom,
          input(ids, {
            paymentOption: 'pay_after',
            termsVersion: 'terms-v1',
            payingGuardianAccountId: ids.staff,
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        tx.tutoringEnrollment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);

      const result = await service.activate(
        'staff-user',
        ids.org,
        ids.classroom,
        input(ids, {
          paymentOption: 'pay_after',
          termsVersion: 'terms-v1',
          payingGuardianAccountId: ids.guardian,
        }),
      );
      const enrollment = await tx.tutoringEnrollment.findUniqueOrThrow({
        where: { id: result.enrollmentId },
      });
      expect(enrollment).toMatchObject({
        paymentOption: 'pay_after',
        firstPurchase: null,
        payingGuardianAccountId: ids.guardian,
        acceptedTermsVersion: 'terms-v1',
      });
    }));
});

/** Another family's child joins the class. */
async function addStudent(tx: Prisma.TransactionClient, ids: Fixture) {
  const second = { family: randomUUID(), account: randomUUID(), learner: randomUUID() };
  await tx.$executeRaw`insert into public.families (id, org_id, display_name)
    values (${second.family}::uuid, ${ids.org}::uuid, 'Second family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id)
    values (${second.account}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
    values (${second.learner}::uuid, ${ids.org}::uuid, ${second.account}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id)
    values (${second.learner}::uuid, ${ids.org}::uuid) on conflict do nothing`;
  await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
    values (${ids.org}::uuid, ${second.learner}::uuid, 'grade_6')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${second.family}::uuid, ${ids.guardian}::uuid, ${second.account}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
    values (${ids.org}::uuid, ${ids.classroom}::uuid, ${second.learner}::uuid)`;
  return second;
}

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    guardian: randomUUID(),
    guardianProfile: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    subject: randomUUID(),
    classroom: randomUUID(),
  };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Activation spec', ${'activation-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid),
    (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid), (${ids.guardian}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child'),
    (${ids.guardianProfile}::uuid, ${ids.org}::uuid, ${ids.guardian}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id) values (${ids.learner}::uuid, ${ids.org}::uuid)
    on conflict do nothing`;
  await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
    values (${ids.org}::uuid, ${ids.learner}::uuid, 'grade_6')`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.org}::uuid, ${ids.subject}::uuid, '2026-01-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.org_classroom_defaults (org_id, meeting_provider)
    values (${ids.org}::uuid, 'daily')`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2026-01-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2026-01-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title, subject)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra with Sam', 'Algebra')`;
  await tx.$executeRaw`insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
    values (${ids.org}::uuid, ${ids.classroom}::uuid, ${ids.tutor}::uuid), (${ids.org}::uuid, ${ids.classroom}::uuid, ${ids.learner}::uuid)`;
  await tx.$executeRaw`insert into public.class_schedules (org_id, title, start_at, end_at, timezone, visibility, source_kind, source_learning_space_id)
    values (${ids.org}::uuid, 'Algebra', ${JANUARY[0]}, ${minutesAfter(JANUARY[0]!, 60)}, 'UTC', 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  return ids;
}
