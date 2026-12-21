/**
 * Runs the ledger repository against a real Postgres with the Supabase
 * migrations applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest credit-ledger.repository.db
 *
 * Every test runs in a transaction that is rolled back, after forcing the
 * deferred ledger invariants to run.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
  readLessonReservation,
} from './credit-ledger.repository';
import { billingAudit } from '../../../test/billing-audit';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

describeDb('credit ledger repository (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function inRollback(
    run: (tx: Prisma.TransactionClient, ids: Fixture) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(async (tx) => {
        const ids = await seed(tx);
        await run(tx, ids);
        await tx.$executeRaw`set constraints all immediate`;
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('purchases, reserves, uses and refunds while tracing each outflow', () =>
    inRollback(async (tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const common = {
        orgId: ids.org,
        billingAccountId: account.id,
        actor: { kind: 'stripe' as const, id: null },
      };
      const lesson = {
        enrollmentId: ids.enrollment,
        occurrenceKey: new Date('2026-12-15T17:00:00Z'),
        learnerProfileId: ids.learner,
      };

      const purchase = await postLedgerOperation(tx, {
        ...common,
        operationKey: 'p1',
        operation: { type: 'purchase', amountMinor: 9000 },
      });
      const replay = await postLedgerOperation(tx, {
        ...common,
        operationKey: 'p1',
        operation: { type: 'purchase', amountMinor: 9000 },
      });
      expect(replay).toEqual({ status: 'duplicate', postingId: purchase.postingId });
      const audit = await billingAudit(tx).findMany({
        where: { orgId: ids.org, targetId: purchase.postingId },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        actorKind: 'stripe',
        action: 'ledger_purchase_posted',
        beforeValues: { balances: { paid_available: 0 } },
        afterValues: { balances: { paid_available: 9000 } },
      });

      await postLedgerOperation(tx, {
        ...common,
        operationKey: 'r1',
        lesson,
        operation: { type: 'reservation', amountMinor: 4500 },
      });
      expect(await readLessonReservation(tx, { ...common, ...lesson })).toEqual({
        paidMinor: 4500,
        promoMinor: 0,
      });

      const use = await postLedgerOperation(tx, {
        ...common,
        operationKey: 'u1',
        lesson,
        operation: { type: 'use' },
      });
      await expect(
        postLedgerOperation(tx, {
          ...common,
          operationKey: 'u2',
          lesson,
          operation: { type: 'use' },
        }),
      ).rejects.toThrow('No credit is reserved for this lesson');

      await postLedgerOperation(tx, {
        ...common,
        operationKey: 'f1',
        operation: { type: 'refund', amountMinor: 4500 },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 0,
        recognized: 4500,
        funding: -4500,
      });

      const traced = await tx.billingCreditAllocation.findMany({
        where: { sourcePostingId: purchase.postingId },
      });
      expect(traced.reduce((total, row) => total + Number(row.amount), 0)).toBe(9000);
      expect(traced.find((row) => row.targetPostingId === use.postingId)?.amount).toBe(
        4500n,
      );
    }));

  it('reverses a lesson use back into reserved credit', () =>
    inRollback(async (tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const common = {
        orgId: ids.org,
        billingAccountId: account.id,
        actor: { kind: 'system' as const, id: null },
      };
      const lesson = {
        enrollmentId: ids.enrollment,
        occurrenceKey: new Date('2026-12-22T17:00:00Z'),
        learnerProfileId: ids.learner,
      };
      await postLedgerOperation(tx, {
        ...common,
        operationKey: 'p',
        operation: { type: 'purchase', amountMinor: 4500 },
      });
      await postLedgerOperation(tx, {
        ...common,
        operationKey: 'r',
        lesson,
        operation: { type: 'reservation', amountMinor: 4500 },
      });
      const use = await postLedgerOperation(tx, {
        ...common,
        operationKey: 'u',
        lesson,
        operation: { type: 'use' },
      });
      await postLedgerOperation(tx, {
        ...common,
        operationKey: 'undo',
        reversesPostingId: use.postingId,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_reserved: 4500,
        recognized: 0,
      });
      expect(await readLessonReservation(tx, { ...common, ...lesson })).toEqual({
        paidMinor: 4500,
        promoMinor: 0,
      });
    }));

  it('audits staff adjustments in the same transaction', () =>
    inRollback(async (tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const posted = await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'goodwill',
        actor: { kind: 'staff', id: ids.staff },
        reason: 'Goodwill for a missed lesson',
        operation: { type: 'staff_adjustment', credit: 'promo', deltaMinor: 1000 },
      });
      const audit = await billingAudit(tx).findFirst({
        where: { targetId: posted.postingId },
      });
      expect(audit).toMatchObject({
        actorId: ids.staff,
        action: 'ledger_staff_adjustment_posted',
      });
    }));
});

interface Fixture {
  org: string;
  family: string;
  staff: string;
  learner: string;
  enrollment: string;
}

async function seed(tx: Prisma.TransactionClient): Promise<Fixture> {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    subject: randomUUID(),
    offering: randomUUID(),
    hold: randomUUID(),
    enrollment: randomUUID(),
  };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Ledger spec', ${'ledger-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2026-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
      'confirmed', now() + interval '1 hour', now(), 'staff', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind, confirmation_method)
    values (${ids.enrollment}::uuid, ${ids.org}::uuid, ${ids.hold}::uuid, ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', '2026-12-15', '{}', '{}', 'stripe', 'credit_payment')`;
  return ids;
}
