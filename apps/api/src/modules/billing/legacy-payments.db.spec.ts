/**
 * TEST-031: legacy Stripe Payment Link payments against a real Postgres with
 * the Supabase migrations applied (TASK-042, TASK-008). Opt in with a
 * disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest legacy-payments.db
 *
 * Each test runs in one rolled-back transaction. Stripe and the schedule are fakes.
 */
import type Stripe from 'stripe';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import {
  familyPaymentEvent,
  paidBookingCheckout,
} from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import {
  confirmLesson,
  fixedOccurrences,
  ledgerInvariants,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BillingDocumentsService } from './billing-documents.service';
import { readBalances } from './credit-ledger.repository';
import { LegacyPaymentsService } from './legacy-payments.service';
import { LessonChargesService } from './lesson-charges.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
jest.mock('@iconicedu/api/modules/booking/booking-access', () => ({
  ...jest.requireActual('@iconicedu/api/modules/booking/booking-access'),
  assertTutoringBookingEnabled: jest.fn().mockResolvedValue(undefined),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

/** Next January, so activation's start date is always in the future. */
const YEAR = new Date().getUTCFullYear() + 1;
const JANUARY = [5, 12, 19, 26].map(
  (day) => new Date(`${YEAR}-01-${String(day).padStart(2, '0')}T17:00:00.000Z`),
);

describeDb('legacy Stripe payments (database)', () => {
  let prisma: PrismaClient;
  const gateway = { retrieveLegacyPayment: jest.fn() };

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  interface Services {
    legacy: LegacyPaymentsService;
    activation: ClassroomActivationService;
    documents: BillingDocumentsService;
    charges: LessonChargesService;
  }

  async function inRollback(
    run: (services: Services, tx: Tx, ids: ExistingClassroom) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, { firstLessonAt: JANUARY[0]! });
          await tx.$executeRaw`insert into public.org_payment_providers (org_id, provider, status, external_account_id, charges_enabled)
            values (${ids.org}::uuid, 'stripe', 'active', 'acct_org', true)`;
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(fixedOccurrences(JANUARY));
          const documents = new BillingDocumentsService(scoped);
          documents.useOccurrenceLister(fixedOccurrences(JANUARY));
          const charges = new LessonChargesService(scoped);
          charges.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: new Date(start.getTime() + 60 * 60_000),
          }));
          const legacy = new LegacyPaymentsService(scoped, {
            gateway,
          } as unknown as StripePaymentProvider);
          await run({ legacy, activation, documents, charges }, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 60_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const stripePayment = (overrides: Record<string, unknown> = {}) => ({
    paymentIntentId: 'pi_link_1',
    status: 'succeeded',
    amountMinor: 18000,
    refundedMinor: 0,
    currency: 'USD',
    paidAt: new Date(`${YEAR - 1}-12-01T15:00:00Z`),
    paymentLinkId: 'plink_monthly',
    ...overrides,
  });

  it('records a verified payment once across manual entry, CSV import and a webhook replay', () =>
    inRollback(async ({ legacy, activation, documents }, tx, ids) => {
      await activation.activate('auth', ids.org, ids.classroom, {
        billingFamilyId: ids.family,
        billingStartDate: `${YEAR}-01-01`,
        legacyCollectionClosed: true,
        reason: 'Moving off the payment link',
      });
      gateway.retrieveLegacyPayment.mockImplementation(async ({ transactionId }) =>
        transactionId === 'pi_link_1' ? stripePayment() : null,
      );
      // Prefill reads the organization's own Stripe account.
      await expect(
        legacy.lookup('auth', ids.org, { transactionId: 'pi_link_1' }),
      ).resolves.toMatchObject({
        sourceAccountId: 'acct_org',
        verifiable: true,
        found: true,
        amountMinor: 18000,
        paymentLinkId: 'plink_monthly',
      });

      // $180 paid in December: $90 paid December lessons (history), $90 is unused.
      const first = await legacy.record('auth', ids.org, {
        familyId: ids.family,
        classroomId: ids.classroom,
        transactionId: 'pi_link_1',
        paymentLinkReference: 'https://buy.stripe.com/test_monthly',
        allocation: 'credit',
        creditMinor: 9000,
        // It covered December's lessons (history) and January's (unused credit).
        coveredUntil: `${YEAR}-01-31`,
        reason: 'December payment link',
      });
      expect(first).toMatchObject({
        duplicate: false,
        payment: {
          verification: 'stripe_verified',
          amountMinor: 18000,
          creditMinor: 9000,
          historicalMinor: 9000,
          paidOn: `${YEAR - 1}-12-01`,
          classroomTitle: 'Algebra with Sam',
        },
      });
      // A repeat is the same record.
      await expect(
        legacy.record('auth', ids.org, {
          familyId: ids.family,
          transactionId: 'pi_link_1',
          allocation: 'credit',
          creditMinor: 9000,
          reason: 'Again',
        }),
      ).resolves.toMatchObject({ duplicate: true, payment: { id: first.payment.id } });

      // The same payment in a CSV is a duplicate in the dry run and the import.
      const csv = [
        'family_id,stripe_account,transaction_id,payment_link,amount,currency,allocation,credit_amount',
        `${ids.family},acct_org,pi_link_1,https://buy.stripe.com/test_monthly,180.00,USD,credit,90.00`,
      ].join('\n');
      for (const apply of [false, true])
        await expect(
          legacy.importCsv('auth', ids.org, { csv, apply, fileName: 'links.csv' }),
        ).resolves.toMatchObject({
          summary: expect.objectContaining({ duplicate: 1, ready: 0 }),
        });

      // Stripe replays the Payment Link's checkout webhook: it names no app
      // payment, so nothing is recorded again.
      const event = {
        account: 'acct_org',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_link_1',
            mode: 'payment',
            payment_status: 'paid',
            payment_intent: 'pi_link_1',
            payment_link: 'plink_monthly',
            amount_total: 18000,
            currency: 'usd',
            metadata: {},
          },
        },
      } as unknown as Stripe.Event;
      expect(familyPaymentEvent(event)).toBeUndefined();
      expect(paidBookingCheckout(event)).toBeUndefined();

      await expect(
        tx.legacyStripePayment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(1);
      const payments = await tx.familyPayment.findMany({ where: { orgId: ids.org } });
      expect(payments).toEqual([
        expect.objectContaining({
          origin: 'legacy_link',
          amountMinor: 9000n,
          stripePaymentIntentId: 'pi_link_1',
          unappliedMinor: 0n,
        }),
      ]);
      expect(payments[0]!.settledAt).not.toBeNull();
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({ paid_available: 9000 });
      await expect(
        tx.billingAuditEvent.count({
          where: { orgId: ids.org, action: 'legacy_payment_recorded' },
        }),
      ).resolves.toBe(1);

      // The first monthly top-up nets the legacy credit: it is never collected again.
      await documents.runOrg(ids.org, new Date(`${YEAR - 1}-12-28T12:00:00Z`));
      const [topUp] = await tx.billingDocument.findMany({ where: { orgId: ids.org } });
      expect(topUp).toMatchObject({
        kind: 'credit_top_up',
        subtotalMinor: 9000n,
        totalDueMinor: 9000n,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 9000,
      });
    }));

  it('previews multiple payments from one link, refunds, mismatches and unresolved rows, then imports only what can be recorded', () =>
    inRollback(async ({ legacy, activation }, tx, ids) => {
      await activation.activate('auth', ids.org, ids.classroom, {
        billingFamilyId: ids.family,
        billingStartDate: `${YEAR}-01-01`,
        legacyCollectionClosed: true,
        reason: 'Moving off the payment link',
      });
      // A second family the same guardian pays for makes their email ambiguous.
      const otherFamily = randomUUID();
      const otherChild = randomUUID();
      await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${otherFamily}::uuid, ${ids.org}::uuid, 'Other')`;
      await tx.$executeRaw`insert into public.accounts (id, org_id) values (${otherChild}::uuid, ${ids.org}::uuid)`;
      await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
        values (${ids.org}::uuid, ${otherFamily}::uuid, ${ids.guardian}::uuid, ${otherChild}::uuid, 'guardian')`;
      // A family in another organization is never matched.
      const foreign = await seedExistingClassroom(tx, { firstLessonAt: JANUARY[0]! });

      const payments: Record<string, ReturnType<typeof stripePayment>> = {
        pi_a: stripePayment({ paymentIntentId: 'pi_a', amountMinor: 4500 }),
        pi_b: stripePayment({ paymentIntentId: 'pi_b', amountMinor: 4500 }),
        pi_refund: stripePayment({
          paymentIntentId: 'pi_refund',
          amountMinor: 4500,
          refundedMinor: 4500,
        }),
        pi_part: stripePayment({
          paymentIntentId: 'pi_part',
          amountMinor: 9000,
          refundedMinor: 2000,
        }),
        pi_eur: stripePayment({ paymentIntentId: 'pi_eur', currency: 'EUR' }),
      };
      gateway.retrieveLegacyPayment.mockImplementation(
        async ({ transactionId }) => payments[transactionId] ?? null,
      );
      const email = `guardian-${ids.org}@example.invalid`;
      const link = 'https://buy.stripe.com/test_monthly';
      const csv = [
        'family_id,guardian_email,classroom_id,stripe_account,transaction_id,payment_link,amount,currency,allocation,evidence,paid_on',
        // Two payments from the same reusable link.
        `${ids.family},,${ids.classroom},acct_org,pi_a,${link},,,credit,`,
        `${ids.family},,,acct_org,pi_b,${link},,,credit,`,
        `${ids.family},,,acct_org,pi_b,${link},,,credit,`,
        `${ids.family},,,acct_org,pi_refund,${link},,,credit,`,
        `${ids.family},,,acct_org,pi_part,${link},,,credit,`,
        `${ids.family},,${ids.classroom},acct_org,pi_eur,${link},,,credit,`,
        `,${email},,acct_org,pi_a2,${link},,,credit,`,
        `${foreign.family},,,acct_org,pi_foreign,${link},,,credit,`,
        `${ids.family},,,acct_org,pi_missing,${link},,,credit,`,
        `${ids.family},,,,${link},${link},,,credit,`,
        // An old account Stripe cannot read: evidence makes it reviewed; without it, history only.
        `${ids.family},,,acct_legacy,ch_old_1,${link},45.00,USD,credit,Bank statement 2025-11,2025-11-03`,
        `${ids.family},,,acct_legacy,ch_old_2,${link},45.00,USD,credit,,2025-11-10`,
        `${ids.family},,,acct_legacy,ch_old_3,${link},45.00,USD,history,,2025-11-17`,
      ].join('\n');

      const preview = await legacy.importCsv('auth', ids.org, { csv, apply: false });
      expect(preview.rows.map((row) => [row.transactionId, row.status])).toEqual([
        ['pi_a', 'ready'],
        ['pi_b', 'ready'],
        ['pi_b', 'duplicate'],
        ['pi_refund', 'refunded'],
        ['pi_part', 'partial'],
        ['pi_eur', 'currency_mismatch'],
        ['pi_a2', 'unresolved'],
        ['pi_foreign', 'unresolved'],
        ['pi_missing', 'unresolved'],
        [link, 'invalid'],
        ['ch_old_1', 'ready'],
        ['ch_old_2', 'invalid'],
        ['ch_old_3', 'ready'],
      ]);
      expect(preview.rows[4]).toMatchObject({ creditMinor: 7000, historicalMinor: 0 });
      expect(preview.rows[10]).toMatchObject({ verification: 'staff_reviewed' });
      // The dry run wrote nothing.
      await expect(
        tx.legacyStripePayment.count({ where: { orgId: ids.org } }),
      ).resolves.toBe(0);

      const applied = await legacy.importCsv('auth', ids.org, {
        csv,
        apply: true,
        fileName: 'links.csv',
      });
      expect(applied.summary).toMatchObject({
        ready: 4,
        partial: 1,
        refunded: 1,
        duplicate: 1,
        currency_mismatch: 1,
        unresolved: 3,
        invalid: 2,
      });
      const rows = await tx.legacyStripePayment.findMany({
        where: { orgId: ids.org },
        orderBy: { transactionId: 'asc' },
      });
      expect(
        rows.map((row) => [row.transactionId, Number(row.creditMinor), row.verification]),
      ).toEqual([
        ['ch_old_1', 4500, 'staff_reviewed'],
        ['ch_old_3', 0, 'unverified'],
        ['pi_a', 4500, 'stripe_verified'],
        ['pi_b', 4500, 'stripe_verified'],
        ['pi_part', 7000, 'stripe_verified'],
        ['pi_refund', 0, 'stripe_verified'],
      ]);
      expect(new Set(rows.map((row) => row.importBatchId))).toEqual(
        new Set([applied.batchId]),
      );
      // Running the same file again records nothing.
      const again = await legacy.importCsv('auth', ids.org, { csv, apply: true });
      expect(again.summary).toMatchObject({ ready: 0, partial: 0, refunded: 0 });
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500 + 4500 + 4500 + 7000,
      });
      expect(await ledgerInvariants(tx, account.id)).toEqual({
        unbalanced: [],
        negative: [],
        overAllocated: [],
      });
      // The family sees every legacy payment, including history-only ones.
      const history = await legacy.creditHistoryForFamily(
        ids.guardianAuth,
        ids.org,
        ids.family,
      );
      expect(history.legacyPayments).toHaveLength(6);
    }));

  it('pays an issued bill, refuses credit for lessons before billing started, and shows which payment paid each lesson', () =>
    inRollback(async ({ legacy, activation, documents, charges }, tx, ids) => {
      await activation.activate('auth', ids.org, ids.classroom, {
        billingFamilyId: ids.family,
        billingStartDate: `${YEAR}-01-01`,
        legacyCollectionClosed: true,
        reason: 'Moving off the payment link',
      });
      gateway.retrieveLegacyPayment.mockImplementation(async ({ transactionId }) =>
        stripePayment({ paymentIntentId: transactionId, amountMinor: 4500 }),
      );
      // Paid only for December lessons, before billing started: history, never credit.
      await expect(
        legacy.record('auth', ids.org, {
          familyId: ids.family,
          classroomId: ids.classroom,
          transactionId: 'pi_december',
          allocation: 'credit',
          coveredUntil: `${YEAR - 1}-12-31`,
          reason: 'December',
        }),
      ).rejects.toMatchObject({ status: 400 });
      await legacy.record('auth', ids.org, {
        familyId: ids.family,
        classroomId: ids.classroom,
        transactionId: 'pi_december',
        allocation: 'history',
        coveredUntil: `${YEAR - 1}-12-31`,
        reason: 'December',
      });

      // The January top-up is issued; a legacy payment the family made against it pays it.
      await documents.runOrg(ids.org, new Date(`${YEAR - 1}-12-28T12:00:00Z`));
      const topUp = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(topUp.totalDueMinor).toBe(18000n);
      gateway.retrieveLegacyPayment.mockImplementation(async ({ transactionId }) =>
        stripePayment({ paymentIntentId: transactionId, amountMinor: 18000 }),
      );
      await legacy.record('auth', ids.org, {
        familyId: ids.family,
        transactionId: 'pi_january',
        allocation: 'bill',
        billDocumentId: topUp.id,
        reason: 'Paid the January top-up by the old link',
      });
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: topUp.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 18000,
      });

      // The first lesson happens; its credit is used and traced to the legacy payment.
      await confirmLesson(tx, ids, JANUARY[0]!);
      await charges.sweep(new Date(JANUARY[0]!.getTime() + 120 * 60_000));
      const history = await legacy.creditHistoryForFamily(
        ids.guardianAuth,
        ids.org,
        ids.family,
      );
      expect(history.lessons).toEqual([
        expect.objectContaining({
          lessonDate: `${YEAR}-01-05`,
          paymentOption: 'lesson_credit',
          amountMinor: 4500,
          status: 'paid',
          sources: [
            expect.objectContaining({
              kind: 'legacy_payment',
              reference: 'pi_january',
              amountMinor: 4500,
            }),
          ],
        }),
      ]);
      expect(history.legacyPayments.map((row) => row.transactionId).sort()).toEqual([
        'pi_december',
        'pi_january',
      ]);
      expect(await ledgerInvariants(tx, account.id)).toEqual({
        unbalanced: [],
        negative: [],
        overAllocated: [],
      });
    }));
});
