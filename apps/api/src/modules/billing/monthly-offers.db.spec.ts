/**
 * ADR-024 against a real Postgres with the Supabase migrations applied: a
 * pay-after child takes every January lesson, the monthly run pays the
 * monthly-lessons saving as credit before the bill, and the bill uses it. Opt
 * in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest monthly-offers.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import {
  confirmLesson,
  fixedOccurrences,
  ledgerInvariants,
  minutesAfter,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BillingDocumentsService } from './billing-documents.service';
import { LessonChargesService } from './lesson-charges.service';
import { readMonthlyProgress, settleMonthlyOffers } from './monthly-offers.reader';
import { noticeEndingOffers } from './offer-endings';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const YEAR = new Date().getUTCFullYear() + 1;
const PREV = YEAR - 1;
const at = (iso: string) => new Date(iso);
/** Every Tuesday of January at 17:00 UTC. */
const LESSONS = Array.from({ length: 31 }, (_, day) =>
  at(`${YEAR}-01-${String(day + 1).padStart(2, '0')}T17:00:00.000Z`),
).filter((date) => date.getUTCDay() === 2);
const MONTH = `${YEAR}-01-01`;

describeDb('monthly-lessons saving (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function inRollback(
    run: (
      services: { documents: BillingDocumentsService; db: PrismaClient },
      tx: Tx,
      ids: ExistingClassroom,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: LESSONS[0]! });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          const occurrences = fixedOccurrences(LESSONS);
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(occurrences);
          const documents = new BillingDocumentsService(scoped);
          documents.useOccurrenceLister(occurrences);
          const charges = new LessonChargesService(scoped);
          charges.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: minutesAfter(start, 60),
          }));
          await tx.$executeRaw`update public.org_billing_settings set month_end_review = 'auto_send'
            where org_id = ${ids.org}::uuid`;
          await activation.activate('auth', ids.org, ids.classroom, {
            billingFamilyId: ids.family,
            billingStartDate: `${YEAR}-01-01`,
            legacyCollectionClosed: true,
            reason: 'Moving the family off the legacy payment link',
            paymentOption: 'pay_after',
            payingGuardianAccountId: ids.guardian,
            termsVersion: 'terms-v1',
          });
          for (const lesson of LESSONS) {
            await confirmLesson(tx, ids, lesson);
            await charges.sweep(minutesAfter(lesson, 120));
          }
          await run({ documents, db: scoped as unknown as PrismaClient }, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  async function publish(tx: Tx, ids: ExistingClassroom, minCount: number) {
    await tx.$executeRaw`insert into public.tutoring_automatic_offers
        (org_id, offer_type, scope, enabled, min_count, basis_points, label, effective_from, created_by_account_id)
      values (${ids.org}::uuid, 'monthly_lessons', 'organization', true, ${minCount}, 1000,
              'Monthly lessons saving', ${`${PREV}-12-01`}::date, ${ids.staff}::uuid)`;
  }

  it('shows progress, pays 10% of January as paid credit before the bill, and never twice', () =>
    inRollback(async ({ documents, db }, tx, ids) => {
      await publish(tx, ids, LESSONS.length);
      const progress = await readMonthlyProgress(db, {
        orgId: ids.org,
        learnerProfileIds: [ids.learner],
        today: `${YEAR}-01-10`,
        now: at(`${YEAR}-01-10T12:00:00Z`),
      });
      expect(progress.get(ids.learner)).toMatchObject({
        minCount: LESSONS.length,
        expected: LESSONS.length,
        month: MONTH,
      });

      await expect(
        documents.runOrg(ids.org, at(`${YEAR}-02-04T00:00:00Z`)),
      ).resolves.toBe(1);
      const settlement = await tx.tutoringOfferSettlement.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      const saving = 450 * LESSONS.length;
      expect(settlement).toMatchObject({
        learnerProfileId: ids.learner,
        lessonsCounted: LESSONS.length,
        savingMinor: BigInt(saving),
      });
      const bill = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(bill).toMatchObject({
        kind: 'lessons_bill',
        subtotalMinor: BigInt(4500 * LESSONS.length),
        totalDueMinor: BigInt(4500 * LESSONS.length - saving),
      });

      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      await expect(
        settleMonthlyOffers(db, account, MONTH, at(`${YEAR}-02-05T00:00:00Z`)),
      ).resolves.toBe(0);
      await expect(
        tx.tutoringOfferSettlement.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(1);
      expect(await ledgerInvariants(tx, account.id)).toEqual({
        unbalanced: [],
        negative: [],
        overAllocated: [],
      });
    }));

  it('pays nothing when a family cancellation leaves the child one lesson short', () =>
    inRollback(async ({ documents }, tx, ids) => {
      await publish(tx, ids, LESSONS.length);
      const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      await tx.$executeRaw`insert into public.tutoring_lesson_changes
          (org_id, enrollment_id, schedule_id, occurrence_key, kind, cancellation,
           scheduled_start_at, scheduled_end_at, reason, actor_account_id, operation_key)
        values (${ids.org}::uuid, ${enrollment.id}::uuid, ${ids.schedule}::uuid, ${LESSONS[1]!},
                'cancellation', 'family_late', ${LESSONS[1]!}, ${minutesAfter(LESSONS[1]!, 60)},
                'Away', ${ids.guardian}::uuid, 'spec-cancel')`;
      await documents.runOrg(ids.org, at(`${YEAR}-02-04T00:00:00Z`));
      await expect(
        tx.tutoringOfferSettlement.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);
    }));

  it('reads the family’s classes for an ending saving and stays quiet when nothing else runs', () =>
    inRollback(async (_services, tx, ids) => {
      await tx.$executeRaw`insert into public.tutoring_automatic_offers
          (org_id, offer_type, scope, enabled, min_count, basis_points, label, effective_from, created_by_account_id)
        values (${ids.org}::uuid, 'weekly_plan', 'organization', true, 2, 1000,
                'Weekly plan saving', ${`${PREV}-12-01`}::date, ${ids.staff}::uuid)`;
      const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      await expect(
        noticeEndingOffers(tx, {
          orgId: ids.org,
          changeId: 'change-1',
          enrollmentId: enrollment.id,
          effectiveFrom: `${YEAR}-02-01`,
          now: at(`${YEAR}-01-20T00:00:00Z`),
        }),
      ).resolves.toEqual([]);
    }));
});
