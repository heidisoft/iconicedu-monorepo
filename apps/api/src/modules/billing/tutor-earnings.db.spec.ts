/**
 * Tutor earnings against a real Postgres with the Supabase migrations applied
 * (TASK-030, TASK-031, TEST-023). Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest tutor-earnings.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ensureBillingAccount } from './credit-ledger.repository';
import { LessonChargesService } from './lesson-charges.service';
import { TutorEarningsService } from './tutor-earnings.service';
import { lockTutorPayAndNotify, resolvePayTiming } from './tutor-pay.repository';
import { approveMonth } from '../../../test/approve-payout-month';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

// 2037 and 2038 have the calendar of 2026 and 2027, so weekdays read naturally and
// today is always before these lessons, as the database clock and triggers expect.
const FIRST = new Date('2038-01-05T17:00:00.000Z');
const SECOND = new Date('2038-01-12T17:00:00.000Z');
const JANUARY = [5, 12, 19, 26].map(
  (day) => new Date(`2038-01-${String(day).padStart(2, '0')}T17:00:00.000Z`),
);
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

describeDb('tutor earnings (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function inRollback(
    run: (
      services: { charges: LessonChargesService; earnings: TutorEarningsService },
      tx: Prisma.TransactionClient,
      ids: Fixture,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seed(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          const charges = new LessonChargesService(scoped);
          charges.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: minutesAfter(start, 60),
          }));
          const earnings = new TutorEarningsService(scoped);
          earnings.useOccurrenceLister(async (_org, scheduleIds, from, to) =>
            JANUARY.filter((start) => start >= from && start < to).map((start) => ({
              scheduleId: scheduleIds[0]!,
              occurrenceKey: start,
              startAt: start,
              endAt: minutesAfter(start, 60),
            })),
          );
          await run({ charges, earnings }, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  async function resolveDelivered(
    tx: Prisma.TransactionClient,
    ids: Fixture,
    occurrenceKey: Date,
    verifiedMinutes: number,
  ) {
    await tx.lessonBillingResolution.create({
      data: {
        orgId: ids.org,
        enrollmentId: ids.enrollment,
        occurrenceKey,
        decision: 'delivered',
        verifiedMinutes,
        actorAccountId: ids.staff,
        reason: 'Checked the recording',
        createdAt: minutesAfter(occurrenceKey, 70),
      },
    });
  }

  const scope = (ids: Fixture, occurrenceKey: Date) => ({
    orgId: ids.org,
    enrollmentId: ids.enrollment,
    scheduleId: ids.schedule,
    occurrenceKey,
  });

  const asTutor = (earnings: TutorEarningsService, profileId: string) =>
    jest
      .spyOn(
        earnings as unknown as { requireTutor: () => Promise<string> },
        'requireTutor',
      )
      .mockResolvedValue(profileId);

  it('records the most specific pay timing on each charge: classroom over tutor over tenant', () =>
    inRollback(async ({ charges }, tx, ids) => {
      await tx.$executeRaw`update public.org_billing_settings set tutor_pay_timing = 'on_collection'
        where org_id = ${ids.org}::uuid`;
      const lessonScope = {
        orgId: ids.org,
        tutorProfileId: ids.tutor,
        classroomId: ids.classroom,
        billingDate: '2038-01-05',
      };
      expect(await resolvePayTiming(tx, lessonScope)).toBe('on_collection');
      await tx.tutorPayTimingOverride.create({
        data: {
          orgId: ids.org,
          tutorProfileId: ids.tutor,
          payTiming: 'on_delivery',
          effectiveFrom: new Date('2038-01-01T00:00:00Z'),
          reason: 'Tutor agreement',
          createdByAccountId: ids.staff,
        },
      });
      expect(await resolvePayTiming(tx, lessonScope)).toBe('on_delivery');
      await tx.tutorPayTimingOverride.create({
        data: {
          orgId: ids.org,
          classroomId: ids.classroom,
          payTiming: 'on_collection',
          effectiveFrom: new Date('2038-01-10T00:00:00Z'),
          reason: 'Late payer',
          createdByAccountId: ids.staff,
        },
      });
      // Not yet effective on the 5th; effective on the 12th.
      expect(await resolvePayTiming(tx, lessonScope)).toBe('on_delivery');
      expect(
        await resolvePayTiming(tx, { ...lessonScope, billingDate: '2038-01-12' }),
      ).toBe('on_collection');

      await resolveDelivered(tx, ids, FIRST, 60);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 200));
      expect(
        await tx.lessonCharge.findFirstOrThrow({ where: { orgId: ids.org } }),
      ).toMatchObject({ outcome: 'billable', payTiming: 'on_delivery' });
    }));

  it('pays the verified minutes of a short lesson, owes a cover-up, and pays another covering tutor at their own rate', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await resolveDelivered(tx, ids, FIRST, 45);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 200));
      const cover = await tx.lessonCoverUp.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(cover).toMatchObject({
        status: 'owed',
        missingMinutes: 15,
        owedPayMinor: 1000n,
        familyShareMinor: 1125n,
        coveringTutorProfileId: ids.tutor,
      });
      expect(cover.deadline.toISOString().slice(0, 10)).toBe('2038-02-04');

      const now = new Date('2038-01-15T12:00:00Z');
      asTutor(earnings, ids.tutor);
      const mine = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      const [period] = mine.periods;
      expect(period!.totals).toMatchObject({
        earnedMinor: 3000,
        // The owed cover-up, plus the 12th awaiting confirmation.
        pendingMinor: 1000 + 4000,
        // The 19th and the 26th.
        scheduledMinor: 8000,
      });
      // ADR-026: tutors never see what families pay.
      expect(mine).not.toHaveProperty('showsFamilyPrice');
      expect(period!.payable[0]!.familyPriceMinor).toBeNull();
      expect(mine.coverUpsOwed).toEqual([
        expect.objectContaining({
          id: cover.id,
          missingMinutes: 15,
          deadline: '2038-02-04',
        }),
      ]);

      // Another tutor with an approved $60 rate covers the 15 minutes.
      await tx.$executeRaw`insert into public.tutoring_pricing_settings
          (org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, approved_at, created_at)
        values (${ids.org}::uuid, ${ids.subject}::uuid, ${ids.coverTutor}::uuid, 'tutor_rate', 'USD',
                '2037-12-01', 6000, '2037-12-01', '2037-12-01')`;
      await earnings.resolveCoverUp(
        'auth',
        ids.org,
        cover.id,
        {
          action: 'confirm',
          coveringTutorProfileId: ids.coverTutor,
          reason: 'Covered on the 14th',
        },
        now,
      );
      expect(
        await tx.lessonCoverUp.findUniqueOrThrow({ where: { id: cover.id } }),
      ).toMatchObject({ status: 'confirmed', coveringPayMinor: 1500n });

      const original = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(original.periods[0]!.totals.earnedMinor).toBe(3000);
      expect(original.coverUpsOwed).toEqual([]);
      asTutor(earnings, ids.coverTutor);
      const covering = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(covering.periods[0]!.totals.earnedMinor).toBe(1500);
      // The covering tutor never sees the original tutor's lessons.
      expect(covering.periods[0]!.payable).toHaveLength(1);
      expect(covering.periods[0]!.other).toHaveLength(0);

      await expect(
        earnings.resolveCoverUp(
          'auth',
          ids.org,
          cover.id,
          { action: 'credit', reason: 'x' },
          now,
        ),
      ).rejects.toThrow('already confirmed');
      expect(
        await billingAudit(tx).count({
          where: { orgId: ids.org, action: 'cover_up_confirmed', targetId: cover.id },
        }),
      ).toBe(1);
    }));

  it('returns the missing minutes to the family as credit when a cover-up will not happen', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await resolveDelivered(tx, ids, FIRST, 45);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 200));
      const cover = await tx.lessonCoverUp.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      await earnings.resolveCoverUp('auth', ids.org, cover.id, {
        action: 'credit',
        reason: 'Family declined the cover-up',
      });
      const [balance] = await tx.$queryRaw<Array<{ amount: bigint }>>`
        select coalesce(sum(line.amount), 0)::bigint as amount
          from public.billing_ledger_postings posting
          join public.billing_ledger_lines line on line.posting_id = posting.id
         where posting.org_id = ${ids.org}::uuid and posting.operation_key = ${`cover-up:${cover.id}:credit`}
           and line.bucket = 'paid_available'
      `;
      expect(Number(balance!.amount)).toBe(1125);
    }));

  it('locks tutor pay when the statement is approved and notifies the tutor once', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await resolveDelivered(tx, ids, FIRST, 60);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 200));
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const [document] = await tx.$queryRaw<Array<{ id: string }>>`
        insert into public.billing_documents
          (org_id, billing_account_id, currency, kind, period_month, subtotal_minor, total_due_minor, generation_key)
        values (${ids.org}::uuid, ${account.id}::uuid, 'USD', 'lessons_bill', '2038-01-01', 4500, 4500, 'spec-bill')
        returning id
      `;
      expect(await lockTutorPayAndNotify(tx, document!.id)).toEqual([
        { orgId: ids.org, tutorProfileId: ids.tutor, month: '2038-01' },
      ]);
      expect(await lockTutorPayAndNotify(tx, document!.id)).toEqual([]);
      const outbox = await tx.$queryRaw<
        Array<{
          payload: { verb: string; earningsMonth: string; recipientProfileIds: string[] };
        }>
      >`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'tutor_earnings:%'
      `;
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.payload).toMatchObject({
        verb: 'billing.tutor_earnings.ready',
        earningsMonth: '2038-01',
        recipientProfileIds: [ids.tutor],
      });

      // Staff later decide the tutor was absent: January keeps its approved pay;
      // the correction is an adjustment in the month it was written.
      await tx.lessonBillingResolution.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          occurrenceKey: FIRST,
          decision: 'teacher_absent',
          actorAccountId: ids.staff,
          reason: 'Tutor did not join after all',
          createdAt: minutesAfter(FIRST, 300),
        },
      });
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 400));
      asTutor(earnings, ids.tutor);
      const january = await earnings.myEarnings(
        'auth',
        ids.org,
        '2038-01',
        new Date('2038-01-06T12:00:00Z'),
      );
      expect(january.periods[0]!.payable[0]).toMatchObject({
        locked: true,
        payMinor: 4000,
      });
    }));

  it('reports every tutor, and the payroll CSV adds up to their payable totals', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await resolveDelivered(tx, ids, FIRST, 60);
      await resolveDelivered(tx, ids, SECOND, 60);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(SECOND, 200));
      await charges.evaluate(scope(ids, SECOND), minutesAfter(SECOND, 200));
      const now = new Date('2038-01-20T12:00:00Z');
      const report = await earnings.report('auth', ids.org, '2038-01', now);
      expect(report.rows).toEqual([
        expect.objectContaining({
          tutorProfileId: ids.tutor,
          totals: expect.objectContaining({ earnedMinor: 8000, payableMinor: 8000 }),
        }),
      ]);
      const unapproved = await earnings.exportPayroll('auth', ids.org, '2038-01', now);
      expect(unapproved.csv.trim().split('\n')).toHaveLength(1);
      expect(unapproved.notApproved).toHaveLength(1);
      const payout = {
        tutorProfileId: ids.tutor,
        currency: 'USD',
        amountMinor: 8000,
        paidOn: '2038-02-01',
        method: 'bank_transfer' as const,
        reference: 'TRX-1',
        periodMonth: '2038-01',
      };
      await expect(
        earnings.recordPayout('auth', ids.org, payout, now),
      ).rejects.toMatchObject({ response: { code: 'payout_not_approved' } });
      await expect(
        earnings.approvePayout(
          'auth',
          ids.org,
          {
            tutorProfileId: ids.tutor,
            currency: 'USD',
            month: '2038-01',
            fingerprint: '0'.repeat(64),
          },
          now,
        ),
      ).rejects.toMatchObject({ response: { code: 'payout_review_changed' } });
      const [review] = await approveMonth(earnings, ids.org, '2038-01', now);
      expect(review).toMatchObject({ payableMinor: 8000, approval: null });
      expect(review!.lessons.map((row) => row.evidence)).toEqual(['staff', 'staff']);

      const exported = await earnings.exportPayroll('auth', ids.org, '2038-01', now);
      expect(exported.notApproved).toEqual([]);
      const rows = exported.csv.trim().split('\n').slice(1);
      expect(rows).toHaveLength(2);
      expect(rows.reduce((sum, line) => sum + Number(line.split(',').at(-5)), 0)).toBe(
        report.rows.reduce((sum, row) => sum + row.totals.payableMinor, 0),
      );

      const margins = await earnings.marginReport('auth', ids.org, '2038-01', 'subject');
      expect(margins.rows).toEqual([
        expect.objectContaining({
          groupName: 'Algebra',
          lessonCount: 2,
          tutorPayMinor: 8000,
          marginMinor: 1000,
          netMarginMinor: 1000,
          lossLessonCount: 0,
        }),
      ]);

      await earnings.recordPayout('auth', ids.org, payout, now);
      // Paying it again is more than was approved, so it has to be explained.
      await expect(
        earnings.recordPayout('auth', ids.org, payout, now),
      ).rejects.toMatchObject({ response: { code: 'payout_over_approved' } });
      const withPayout = await earnings.report('auth', ids.org, '2038-01', now);
      expect(withPayout.rows[0]!.paidOutMinor).toBe(8000);
      expect(
        await billingAudit(tx).count({
          where: { orgId: ids.org, action: 'tutor_payout_recorded' },
        }),
      ).toBe(1);
    }));

  it('voids a wrong payout and records its correction, keeping both (TASK-031)', () =>
    inRollback(async ({ earnings }, tx, ids) => {
      const now = new Date('2038-01-20T12:00:00Z');
      await approveMonth(earnings, ids.org, '2038-01', now);
      const { id } = await earnings.recordPayout(
        'auth',
        ids.org,
        {
          tutorProfileId: ids.tutor,
          currency: 'USD',
          amountMinor: 80000,
          paidOn: '2038-02-01',
          method: 'bank_transfer',
          reference: 'TRX-TYPO',
          periodMonth: '2038-01',
          note: 'Advance',
        },
        now,
      );
      const result = await earnings.voidPayout('auth', ids.org, id, {
        reason: 'Typed an extra zero',
        replacement: {
          currency: 'USD',
          amountMinor: 8000,
          paidOn: '2038-02-01',
          method: 'bank_transfer',
          reference: 'TRX-1',
          periodMonth: '2038-01',
        },
      });
      expect(result).toMatchObject({
        id,
        voided: true,
        replacementId: expect.any(String),
      });
      await expect(
        earnings.voidPayout('auth', ids.org, id, { reason: 'Again' }),
      ).rejects.toMatchObject({ response: { code: 'payout_already_voided' } });

      const { payouts } = await earnings.listPayouts('auth', ids.org, '2038-01');
      expect(payouts).toHaveLength(2);
      const original = payouts.find((payout) => payout.id === id)!;
      const replacement = payouts.find((payout) => payout.id === result.replacementId)!;
      expect(original).toMatchObject({
        amountMinor: 80000,
        voided: { reason: 'Typed an extra zero' },
        replacedByPayoutId: replacement.id,
      });
      expect(replacement).toMatchObject({
        amountMinor: 8000,
        tutorProfileId: ids.tutor,
        voided: null,
        replacesPayoutId: id,
      });
      const report = await earnings.report('auth', ids.org, '2038-01', now);
      expect(report.rows[0]?.paidOutMinor ?? 0).toBe(8000);
      // The tutor alone hears about the payment, and then about its correction.
      const told = await tx.$queryRaw<
        Array<{ key: string; payload: Record<string, unknown> }>
      >`
        select dedupe_key as key, payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'tutor_payout:%'
      `;
      expect(told).toHaveLength(2);
      expect(told.find((row) => row.key === `tutor_payout:${id}`)!.payload).toMatchObject(
        {
          verb: 'billing.tutor_payout.recorded',
          recipientProfileIds: [ids.tutor],
          amountMinor: 80000,
          changeKind: 'recorded',
          earningsMonth: '2038-01',
        },
      );
      expect(
        told.find((row) => row.key === `tutor_payout:${replacement.id}`)!.payload,
      ).toMatchObject({ amountMinor: 8000, changeKind: 'corrected' });
      const actions = await billingAudit(tx).findMany({
        where: { orgId: ids.org, action: { startsWith: 'tutor_payout_' } },
        select: { action: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(actions.map((row) => row.action).sort()).toEqual([
        'tutor_payout_approved',
        'tutor_payout_corrected',
        'tutor_payout_recorded',
        'tutor_payout_voided',
      ]);
      // Voids are append-only; the savepoint keeps the test transaction usable.
      await tx.$executeRaw`savepoint void_is_append_only`;
      await expect(
        tx.$executeRaw`delete from public.tutor_payout_voids where payout_id = ${id}::uuid`,
      ).rejects.toThrow();
      await tx.$executeRaw`rollback to savepoint void_is_append_only`;
    }));

  it('locks tutor pay for a family month that closed without a lessons bill (TASK-031)', () =>
    inRollback(async ({ charges }, tx, ids) => {
      await resolveDelivered(tx, ids, FIRST, 60);
      await charges.evaluate(scope(ids, FIRST), minutesAfter(FIRST, 200));
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const month = {
        orgId: ids.org,
        billingAccountId: account.id,
        periodMonth: '2038-01-01',
      };
      expect(await lockTutorPayAndNotify(tx, month)).toEqual([
        { orgId: ids.org, tutorProfileId: ids.tutor, month: '2038-01' },
      ]);
      expect(await lockTutorPayAndNotify(tx, month)).toEqual([]);
      const [lock] = await tx.$queryRaw<
        Array<{ documentId: string | null; billingAccountId: string | null }>
      >`
        select document_id as "documentId", billing_account_id as "billingAccountId"
          from public.tutor_pay_locks where org_id = ${ids.org}::uuid
      `;
      expect(lock).toEqual({ documentId: null, billingAccountId: account.id });
    }));
});

type Fixture = Awaited<ReturnType<typeof seed>>;

async function completion(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  profileId: string,
  role: 'child' | 'educator',
  occurrenceKey: Date,
  status: 'confirmed' | 'auto_confirmed',
  resolvedAt: Date,
) {
  await tx.$executeRaw`
    insert into public.class_session_completions
      (org_id, schedule_id, occurrence_key, profile_id, role, status, session_end_at,
       expires_at, resolved_at, confirmed_at, updated_at)
    values (${ids.org}::uuid, ${ids.schedule}::uuid, ${occurrenceKey}, ${profileId}::uuid,
            ${role}::public.class_schedule_participant_role,
            ${status}::public.class_session_completion_status,
            ${minutesAfter(occurrenceKey, 60)}, ${minutesAfter(occurrenceKey, 60 + 3 * 24 * 60)},
            ${resolvedAt}, ${resolvedAt}, ${resolvedAt})
  `;
}

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    coverAccount: randomUUID(),
    coverTutor: randomUUID(),
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    subject: randomUUID(),
    offering: randomUUID(),
    hold: randomUUID(),
    enrollment: randomUUID(),
    classroom: randomUUID(),
    schedule: randomUUID(),
  };
  const quote = {
    pricing: [
      {
        startAt: FIRST.toISOString(),
        billingDate: '2038-01-05',
        snapshot: {
          lessonDate: '2038-01-05',
          baseMinutes: 60,
          lessonMinutes: 60,
          tutorRateMinor: 4000,
          margin: { kind: 'fixed', minorUnits: 500 },
          tutorPayMinor: 4000,
          marginMinor: 500,
          discountMinor: 0,
          familySubtotalMinor: 4500,
        },
      },
    ],
  };
  const policy = { billingTimezone: 'UTC', baseMinutes: 60, noShowBillable: true };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Tutor earnings spec', ${'tutor-earnings-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid), (${ids.coverAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child'),
    (${ids.coverTutor}::uuid, ${ids.org}::uuid, ${ids.coverAccount}::uuid, 'educator')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid), (${ids.coverTutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2037-12-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2037-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2037-12-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2037-12-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${FIRST}, ${minutesAfter(FIRST, 60)}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
      'confirmed', now() + interval '1 hour', now(), 'staff', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
      confirmation_method, classroom_id, provisioning_status, provisioned_at)
    values (${ids.enrollment}::uuid, ${ids.org}::uuid, ${ids.hold}::uuid, ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', '2038-01-01',
      ${JSON.stringify(policy)}::jsonb, ${JSON.stringify(quote)}::jsonb, 'stripe', 'credit_payment',
      ${ids.classroom}::uuid, 'provisioned', now())`;
  return ids;
}
