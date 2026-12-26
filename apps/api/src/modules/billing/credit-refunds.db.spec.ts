/**
 * Refunds of unused credit against a real Postgres with the Supabase
 * migrations applied (TASK-012). Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest credit-refunds.db
 *
 * Each test runs in one transaction that is rolled back after the deferred
 * ledger invariants are forced to run. Stripe is a fake.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { RefundUpdateObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
} from './credit-ledger.repository';
import { CreditRefundsService } from './credit-refunds.service';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
  // Everyone, as for the role; teams are tested live.
  billingScope: jest.fn(async () => null),
}));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

describeDb('credit refunds (database)', () => {
  let prisma: PrismaClient;
  const gateway = {
    createRefund: jest.fn(),
    retrieveRefund: jest.fn(),
  };

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (
      service: CreditRefundsService,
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
          });
          requireBillingStaff.mockResolvedValue(ids.staff);
          const service = new CreditRefundsService(
            scoped as unknown as PrismaService,
            { gateway } as unknown as StripePaymentProvider,
            new RefundUpdateObservers(),
          );
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('returns credit to the newest purchase first, by Stripe or by a staff payout, then completes', () =>
    inRollback(async (service, tx, ids) => {
      // Older: a paid checkout. Newer: paid credit staff added for a cash payment.
      const purchase = await fundByCheckout(
        tx,
        ids,
        4500,
        'pi_card',
        new Date('2027-01-02T10:00:00Z'),
      );
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: purchase.accountId,
        operationKey: 'cash',
        operation: { type: 'staff_adjustment', credit: 'paid', deltaMinor: 2000 },
        actor: { kind: 'staff', id: ids.staff },
        reason: 'Cash received',
      });
      gateway.createRefund.mockResolvedValue({
        id: 're_1',
        status: 'pending',
        failureReason: null,
      });

      const refund = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'usd',
        amountMinor: 6000,
        reason: 'Family withdrew',
      });
      expect(refund).toMatchObject({ status: 'approved', amountMinor: 6000 });
      expect(refund.portions).toEqual([
        expect.objectContaining({
          method: 'manual',
          amountMinor: 2000,
          status: 'manual_payout_required',
        }),
        expect.objectContaining({
          method: 'stripe',
          amountMinor: 4000,
          status: 'pending',
          providerRefundId: 're_1',
        }),
      ]);
      expect(gateway.createRefund).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acct_org',
          paymentIntentId: 'pi_card',
          amountMinor: 4000,
        }),
      );
      expect(await readBalances(tx, purchase.accountId)).toMatchObject({
        paid_available: 500,
        funding: -500,
      });

      // More than what is left cannot be requested.
      await expect(
        service.refundByStaff('auth', ids.org, {
          familyId: ids.family,
          currency: 'USD',
          amountMinor: 501,
          reason: 'Again',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'not_enough_credit' }),
      });

      await service.applyProviderUpdate({
        refundId: 're_1',
        status: 'succeeded',
        failureReason: null,
      });
      const manual = refund.portions.find((portion) => portion.method === 'manual')!;
      const done = await service.recordManualPayout(
        'auth',
        ids.org,
        manual.id!,
        'BANK-123',
      );
      expect(done).toMatchObject({ status: 'completed' });
      expect(done.portions.map((portion) => portion.status)).toEqual([
        'paid_out',
        'succeeded',
      ]);
    }));

  it('refunds credit bought by a family payment (Add credit, auto-reload) to its card', () =>
    inRollback(async (service, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const posted = await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'purchase:pi_reload',
        operation: { type: 'purchase', amountMinor: 3000 },
        actor: { kind: 'stripe', id: null },
        externalReference: 'pi_reload',
      });
      await tx.familyPayment.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          origin: 'auto_reload',
          status: 'paid',
          quoteVersion: 'b'.repeat(64),
          amountMinor: 3000n,
          stripeAccountId: 'acct_org',
          stripePaymentIntentId: 'pi_reload',
          paidAt: new Date('2027-01-03T10:00:00Z'),
          settledAt: new Date('2027-01-03T10:00:00Z'),
          purchasePostingId: posted.postingId,
        },
      });
      gateway.createRefund.mockResolvedValue({
        id: 're_reload',
        status: 'pending',
        failureReason: null,
      });

      const refund = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 1200,
        reason: 'Family withdrew',
      });
      expect(refund.portions).toEqual([
        expect.objectContaining({
          method: 'stripe',
          amountMinor: 1200,
          status: 'pending',
        }),
      ]);
      expect(gateway.createRefund).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acct_org',
          paymentIntentId: 'pi_reload',
          amountMinor: 1200,
        }),
      );
    }));

  it('returns the card fee with a whole payment’s refund unless staff keep it (ADR-035)', () =>
    inRollback(async (service, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      for (const [intent, paidAt, version] of [
        ['pi_older', '2027-01-03T10:00:00Z', 'c'],
        ['pi_newer', '2027-01-04T10:00:00Z', 'd'],
      ] as const) {
        const posted = await postLedgerOperation(tx, {
          orgId: ids.org,
          billingAccountId: account.id,
          operationKey: `purchase:${intent}`,
          operation: { type: 'purchase', amountMinor: 3000 },
          actor: { kind: 'stripe', id: null },
          externalReference: intent,
        });
        await tx.familyPayment.create({
          data: {
            orgId: ids.org,
            billingAccountId: account.id,
            currency: 'USD',
            provider: 'stripe',
            origin: 'checkout',
            status: 'paid',
            quoteVersion: version.repeat(64),
            amountMinor: 3000n,
            cardFeeMinor: 117n,
            cardFeeTaxMinor: 12n,
            stripeAccountId: 'acct_org',
            stripePaymentIntentId: intent,
            paidAt: new Date(paidAt),
            settledAt: new Date(paidAt),
            purchasePostingId: posted.postingId,
          },
        });
      }
      gateway.createRefund
        .mockResolvedValueOnce({ id: 're_kept', status: 'pending', failureReason: null })
        .mockResolvedValueOnce({
          id: 're_whole',
          status: 'pending',
          failureReason: null,
        });

      // Staff keep the fee: only what the newer payment bought goes back.
      const kept = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 3000,
        reason: 'Family withdrew',
        includeCardFee: false,
      });
      expect(kept.portions).toEqual([
        expect.objectContaining({ amountMinor: 3000, cardFeeRefundMinor: 0 }),
      ]);
      expect(gateway.createRefund).toHaveBeenLastCalledWith(
        expect.objectContaining({ paymentIntentId: 'pi_newer', amountMinor: 3000 }),
      );

      // By default the whole older payment goes back with its fee and tax.
      const whole = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 3000,
        reason: 'Family withdrew',
      });
      expect(whole.portions).toEqual([
        expect.objectContaining({ amountMinor: 3000, cardFeeRefundMinor: 129 }),
      ]);
      expect(gateway.createRefund).toHaveBeenLastCalledWith(
        expect.objectContaining({ paymentIntentId: 'pi_older', amountMinor: 3129 }),
      );
      // The fee never entered the credit, so none is left.
      await expect(readBalances(tx, account.id)).resolves.toMatchObject({
        paid_available: 0,
      });
    }));

  it('returns the card fee with the portion that finishes a payment refunded in parts (ADR-035 phase 2b)', () =>
    inRollback(async (service, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const posted = await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'purchase:pi_parts',
        operation: { type: 'purchase', amountMinor: 3000 },
        actor: { kind: 'stripe', id: null },
        externalReference: 'pi_parts',
      });
      await tx.familyPayment.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          origin: 'checkout',
          status: 'paid',
          quoteVersion: 'e'.repeat(64),
          amountMinor: 3000n,
          cardFeeMinor: 117n,
          cardFeeTaxMinor: 12n,
          stripeAccountId: 'acct_org',
          stripePaymentIntentId: 'pi_parts',
          paidAt: new Date('2027-01-03T10:00:00Z'),
          settledAt: new Date('2027-01-03T10:00:00Z'),
          purchasePostingId: posted.postingId,
        },
      });
      gateway.createRefund
        .mockResolvedValueOnce({
          id: 're_part_1',
          status: 'pending',
          failureReason: null,
        })
        .mockResolvedValueOnce({
          id: 're_part_2',
          status: 'pending',
          failureReason: null,
        });

      // The first part keeps the fee.
      const first = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 1000,
        reason: 'Fewer lessons',
      });
      expect(first.portions).toEqual([
        expect.objectContaining({ amountMinor: 1000, cardFeeRefundMinor: 0 }),
      ]);
      expect(gateway.createRefund).toHaveBeenLastCalledWith(
        expect.objectContaining({ paymentIntentId: 'pi_parts', amountMinor: 1000 }),
      );

      // The part that finishes the payment returns its fee and tax, once.
      const last = await service.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 2000,
        reason: 'Family withdrew',
      });
      expect(last.portions).toEqual([
        expect.objectContaining({ amountMinor: 2000, cardFeeRefundMinor: 129 }),
      ]);
      expect(gateway.createRefund).toHaveBeenLastCalledWith(
        expect.objectContaining({ paymentIntentId: 'pi_parts', amountMinor: 2129 }),
      );
    }));

  it('refunds a payment kept as credit once it has gone unused for 7 days, against that payment only', () =>
    inRollback(async (service, tx, ids) => {
      const settledAt = new Date('2027-01-02T10:00:00Z');
      const purchase = await fundByCheckout(
        tx,
        ids,
        4500,
        'pi_lapsed',
        settledAt,
        'credit_only',
      );
      gateway.createRefund.mockResolvedValue({
        id: 're_auto',
        status: 'succeeded',
        failureReason: null,
      });

      await expect(
        service.sweep(new Date('2027-01-08T10:00:00Z')),
      ).resolves.toMatchObject({
        automatic: 0,
      });
      await expect(
        service.sweep(new Date('2027-01-09T10:01:00Z')),
      ).resolves.toMatchObject({
        automatic: 1,
      });
      const request = await tx.creditRefundRequest.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(request).toMatchObject({
        origin: 'unplaced_checkout',
        status: 'completed',
        amountMinor: 4500n,
        bookingCheckoutAttemptId: purchase.attemptId,
      });
      expect(await readBalances(tx, purchase.accountId)).toMatchObject({
        paid_available: 0,
      });
      // Only once.
      await expect(
        service.sweep(new Date('2027-01-10T10:00:00Z')),
      ).resolves.toMatchObject({
        automatic: 0,
      });
    }));

  it('lets a guardian with billing permission ask, and staff reject', () =>
    inRollback(async (service, tx, ids) => {
      await fundByCheckout(tx, ids, 4500, 'pi_card', new Date('2027-01-02T10:00:00Z'));
      const asked = await service.requestByGuardian(
        ids.guardianAuth,
        ids.org,
        ids.family,
        {
          currency: 'USD',
          amountMinor: 4500,
          reason: 'Moving away',
        },
      );
      expect(asked).toMatchObject({ status: 'requested', amountMinor: 4500 });
      // Family views never show provider ids.
      await expect(
        service.requestByGuardian(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          amountMinor: 1,
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'not_enough_credit' }),
      });
      const rejected = await service.reject(
        'auth',
        ids.org,
        asked.id,
        'Lessons still booked',
      );
      expect(rejected.status).toBe('rejected');
      await expect(
        service.requestByGuardian(randomUUID(), ids.org, ids.family, {
          currency: 'USD',
          amountMinor: 100,
        }),
      ).rejects.toThrow('Billing permission required');
    }));
});

type Fixture = Awaited<ReturnType<typeof seed>>;

async function fundByCheckout(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  amountMinor: number,
  paymentIntentId: string,
  settledAt: Date,
  outcome: 'confirmed' | 'credit_only' = 'credit_only',
) {
  const account = await ensureBillingAccount(tx, {
    orgId: ids.org,
    familyId: ids.family,
    currency: 'USD',
  });
  const posted = await postLedgerOperation(tx, {
    orgId: ids.org,
    billingAccountId: account.id,
    operationKey: `purchase:${paymentIntentId}`,
    operation: { type: 'purchase', amountMinor },
    actor: { kind: 'stripe', id: null },
    externalReference: paymentIntentId,
  });
  const attemptId = randomUUID();
  const holdId = randomUUID();
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${holdId}::uuid, ${ids.org}::uuid, ${'hold-' + holdId}, ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
      'expired', now() + interval '1 hour', now(), 'staff', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.booking_checkout_attempts
      (id, org_id, hold_id, payer_account_id, quote_version, currency, amount_minor, stripe_account_id,
       stripe_session_id, stripe_payment_intent_id, payment_verified_at, settled_at, settlement_outcome,
       purchase_posting_id, enrollment_id)
    values (${attemptId}::uuid, ${ids.org}::uuid, ${holdId}::uuid, ${ids.guardian}::uuid, ${'a'.repeat(64)}, 'USD',
      ${amountMinor}, 'acct_org', ${'cs_' + paymentIntentId}, ${paymentIntentId}, ${settledAt}, ${settledAt},
      ${outcome}, ${posted.postingId}::uuid, null)`;
  return { accountId: account.id, attemptId, postingId: posted.postingId };
}

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    guardian: randomUUID(),
    guardianAuth: randomUUID(),
    guardianProfile: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    subject: randomUUID(),
    offering: randomUUID(),
  };
  await tx.$executeRaw`insert into auth.users (id, email) values (${ids.guardianAuth}::uuid, ${ids.guardianAuth + '@example.invalid'})`;
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Refund spec', ${'refund-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status) values (${ids.guardian}::uuid, ${ids.org}::uuid, ${ids.guardianAuth}::uuid, 'active')`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child'),
    (${ids.guardianProfile}::uuid, ${ids.org}::uuid, ${ids.guardian}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2026-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  return ids;
}
