/**
 * Daily provider reconciliation against a real Postgres with the Supabase
 * migrations applied (TASK-028). Stripe is a stub. Opt in with a disposable
 * local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest provider-reconciliation.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type {
  ProviderActivity,
  StripeConnectGateway,
} from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ensureBillingAccount } from './credit-ledger.repository';
import { ProviderReconciliationService } from './provider-reconciliation.service';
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

const NOW = new Date('2026-12-06T02:00:00Z');
const QUOTE = 'a'.repeat(64);

describeDb('provider reconciliation (database)', () => {
  let prisma: PrismaClient;
  const listSucceededActivity = jest.fn<Promise<ProviderActivity[]>, unknown[]>();

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (
      service: ProviderReconciliationService,
      tx: Prisma.TransactionClient,
      ids: { org: string; staff: string; account: string },
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = {
            org: randomUUID(),
            staff: randomUUID(),
            family: randomUUID(),
            account: '',
          };
          await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Reconciliation spec', ${'reconciliation-spec-' + ids.org})`;
          await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
          await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid)`;
          const account = await ensureBillingAccount(tx, {
            orgId: ids.org,
            familyId: ids.family,
            currency: 'USD',
          });
          ids.account = account.id;
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          requireBillingStaff.mockResolvedValue(ids.staff);
          const gateway = { listSucceededActivity } as unknown as StripeConnectGateway;
          const service = new ProviderReconciliationService(scoped, {
            gateway,
          } as unknown as StripePaymentProvider);
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  async function paidPayment(
    tx: Prisma.TransactionClient,
    ids: { org: string; account: string },
    intentId: string,
    amountMinor: number,
    paidAt: string,
  ) {
    await tx.$executeRaw`
      insert into public.family_payments
        (org_id, billing_account_id, currency, provider, origin, quote_version, amount_minor,
         status, stripe_account_id, stripe_payment_intent_id, paid_at)
      values (${ids.org}::uuid, ${ids.account}::uuid, 'USD', 'stripe', 'checkout', ${QUOTE},
        ${amountMinor}::bigint, 'paid', 'acct_org', ${intentId}, ${paidAt}::timestamptz)`;
  }

  const providerPayment = (
    id: string,
    amountMinor: number,
    at: string,
  ): ProviderActivity => ({
    objectKind: 'payment',
    id,
    amountMinor,
    currency: 'USD',
    occurredAt: new Date(at),
  });

  it('records each difference once and lets staff resolve it', () =>
    inRollback(async (service, tx, ids) => {
      await paidPayment(tx, ids, 'pi_match', 5000, '2026-12-05T10:01:00Z');
      await paidPayment(tx, ids, 'pi_short', 4000, '2026-12-05T11:01:00Z');
      await paidPayment(tx, ids, 'pi_ghost', 3000, '2026-12-05T12:00:00Z');
      // Created before midnight at Stripe, confirmed after: still a match.
      await paidPayment(tx, ids, 'pi_midnight', 2000, '2026-12-06T00:02:00Z');
      listSucceededActivity.mockResolvedValue([
        providerPayment('pi_match', 5000, '2026-12-05T10:00:00Z'),
        providerPayment('pi_short', 4500, '2026-12-05T11:00:00Z'),
        providerPayment('pi_unknown', 7000, '2026-12-05T13:00:00Z'),
        providerPayment('pi_midnight', 2000, '2026-12-05T23:59:00Z'),
      ]);

      await expect(service.reconcileOrg(ids.org, 'acct_org', NOW)).resolves.toBe(
        'recorded',
      );
      expect(listSucceededActivity).toHaveBeenCalledWith({
        accountId: 'acct_org',
        from: new Date('2026-12-04T00:00:00Z'),
        to: new Date('2026-12-07T00:00:00Z'),
      });
      // A retried worker finds the completed run and writes nothing.
      await expect(service.reconcileOrg(ids.org, 'acct_org', NOW)).resolves.toBe(
        'skipped',
      );

      const overview = await service.overview('auth', ids.org);
      expect(overview.runs).toEqual([
        expect.objectContaining({
          runDate: '2026-12-05',
          status: 'differences',
          providerCount: 4,
          ledgerCount: 3,
          differenceCount: 3,
        }),
      ]);
      expect(
        overview.differences
          .map((d) => [
            d.kind,
            d.providerObjectId,
            d.providerAmountMinor,
            d.ledgerAmountMinor,
          ])
          .sort(),
      ).toEqual([
        ['amount_mismatch', 'pi_short', 4500, 4000],
        ['missing_at_provider', 'pi_ghost', null, 3000],
        ['missing_in_ledger', 'pi_unknown', 7000, null],
      ]);

      const ghost = overview.differences.find((d) => d.providerObjectId === 'pi_ghost')!;
      const after = await service.resolve(
        'auth',
        ids.org,
        ghost.id,
        'Test payment voided at Stripe',
      );
      expect(after.differences.find((d) => d.id === ghost.id)).toEqual(
        expect.objectContaining({ resolutionNote: 'Test payment voided at Stripe' }),
      );
      expect((await service.overview('auth', ids.org)).differences).toHaveLength(2);
      await expect(service.resolve('auth', ids.org, ghost.id, 'again')).rejects.toThrow(
        'already resolved',
      );
      await expect(
        billingAudit(tx).count({
          where: { orgId: ids.org, action: 'reconciliation_difference_resolved' },
        }),
      ).resolves.toBe(1);
    }));

  it('keeps a failed day as history and tries it again', () =>
    inRollback(async (service, _tx, ids) => {
      listSucceededActivity.mockRejectedValueOnce(new Error('Stripe is unavailable'));
      await expect(service.reconcileOrg(ids.org, 'acct_org', NOW)).resolves.toBe(
        'failed',
      );
      listSucceededActivity.mockResolvedValueOnce([]);
      await expect(service.reconcileOrg(ids.org, 'acct_org', NOW)).resolves.toBe(
        'recorded',
      );

      const { runs, differences } = await service.overview('auth', ids.org);
      expect(runs.map((run) => [run.status, run.error])).toEqual(
        expect.arrayContaining([
          ['failed', 'Stripe is unavailable'],
          ['clean', null],
        ]),
      );
      expect(differences).toEqual([]);
    }));
});
