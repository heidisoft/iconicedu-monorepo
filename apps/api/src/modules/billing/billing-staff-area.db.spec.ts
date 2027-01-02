/**
 * The staff billing area against a real Postgres with the Supabase migrations
 * applied (TASK-019, TASK-024, TASK-035, TASK-009 resend; part of TEST-026).
 * Stripe is a stub. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest billing-staff-area.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { StripeConnectGateway } from '@iconicedu/api/modules/payments/stripe/stripe-connect.gateway';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingStaffAreaService } from './billing-staff-area.service';
import { ensureBillingAccount } from './credit-ledger.repository';
import type { FamilyBillingService } from './family-billing.service';
import { billingAudit } from '../../../test/billing-audit';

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

const NOW = new Date('2026-12-07T12:00:00Z');
const QUOTE = 'b'.repeat(64);

type Ids = {
  org: string;
  staff: string;
  family: string;
  account: string;
  document: string;
};

describeDb('staff billing area (database)', () => {
  let prisma: PrismaClient;
  const listPayouts = jest.fn();

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function seedOrg(tx: Prisma.TransactionClient, name: string): Promise<Ids> {
    const ids = {
      org: randomUUID(),
      staff: randomUUID(),
      family: randomUUID(),
      guardian: randomUUID(),
      learnerAccount: randomUUID(),
      account: '',
      document: randomUUID(),
    };
    await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, ${name}, ${'staff-area-spec-' + ids.org})`;
    await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, ${name + ' family'})`;
    await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.guardian}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
    await tx.$executeRaw`insert into public.profiles (org_id, account_id, kind) values (${ids.org}::uuid, ${ids.guardian}::uuid, 'guardian')`;
    await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
    await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
      values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
    const account = await ensureBillingAccount(tx, {
      orgId: ids.org,
      familyId: ids.family,
      currency: 'USD',
    });
    ids.account = account.id;

    // A lessons bill of 90.00, issued and due 2026-12-01: past due on NOW.
    await tx.$executeRaw`insert into public.billing_documents
        (id, org_id, billing_account_id, currency, kind, period_month, subtotal_minor, total_due_minor, generation_key)
      values (${ids.document}::uuid, ${ids.org}::uuid, ${ids.account}::uuid, 'USD', 'lessons_bill', '2026-10-01', 9000, 9000, ${'gen-' + ids.document})`;
    await tx.$executeRaw`insert into public.billing_document_lines (org_id, document_id, line_kind, description, amount_minor)
      values (${ids.org}::uuid, ${ids.document}::uuid, 'lessons_credit', 'Algebra lessons', 9000)`;
    await tx.$executeRaw`update public.billing_documents set status = 'issued', number = 1, issued_at = '2026-11-20T00:00:00Z', due_date = '2026-12-01'
      where id = ${ids.document}::uuid`;

    // A recorded payment of 30.00 applied to the bill on 2026-12-03.
    const [payment] = await tx.$queryRaw<
      Array<{ id: string }>
    >`insert into public.family_payments
        (org_id, billing_account_id, currency, provider, origin, quote_version, amount_minor, status, paid_at, external_reference)
      values (${ids.org}::uuid, ${ids.account}::uuid, 'USD', 'manual', 'staff_record', ${QUOTE}, 3000, 'paid', '2026-12-03T10:00:00Z', 'TRANSFER-7')
      returning id`;
    await tx.$executeRaw`insert into public.family_payment_items (org_id, payment_id, item_kind, document_id, quoted_minor, applied_minor, position)
      values (${ids.org}::uuid, ${payment!.id}::uuid, 'document', ${ids.document}::uuid, 3000, 3000, 0)`;
    return ids;
  }

  async function inRollback(
    run: (
      service: BillingStaffAreaService,
      tx: Prisma.TransactionClient,
      ids: Ids,
      other: Ids,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedOrg(tx, 'Rivera');
          const other = await seedOrg(tx, 'Elsewhere');
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          requireBillingStaff.mockResolvedValue(ids.staff);
          const familyBilling = {
            summaryForStaff: jest.fn().mockResolvedValue({
              familyId: ids.family,
              classrooms: [],
              accounts: [],
              onlinePayments: false,
            }),
          } as unknown as FamilyBillingService;
          const service = new BillingStaffAreaService(
            scoped,
            {
              gateway: { listPayouts } as unknown as StripeConnectGateway,
            } as unknown as StripePaymentProvider,
            familyBilling,
          );
          await run(service, tx, ids, other);
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  it('shows the overview and payments received for this organization only', () =>
    inRollback(async (service, _tx, ids, other) => {
      const overview = await service.overview('auth-user', ids.org, NOW);
      expect(requireBillingStaff).toHaveBeenCalledWith(
        'auth-user',
        ids.org,
        'billing.view',
      );
      expect(overview).toMatchObject({
        month: '2026-12',
        totals: [
          { currency: 'USD', collectedMinor: 3000, pastDueMinor: 6000, dueMinor: 0 },
        ],
        nextStatementDate: '2027-01-04',
        nextTopUpDate: '2026-12-27',
      });
      // The past-due bill, and the recorded payment that has not settled onto the ledger.
      expect(overview.openExceptionCount).toBe(2);

      const received = await service.paymentsReceived('auth-user', ids.org, {}, NOW);
      expect(received.payments).toHaveLength(1);
      expect(received.payments[0]).toMatchObject({
        familyId: ids.family,
        method: 'recorded_external',
        amountMinor: 3000,
        externalReference: 'TRANSFER-7',
        stripeUrl: null,
        splits: [{ kind: 'document', quotedMinor: 3000, appliedMinor: 3000 }],
      });
      expect(received.payments.some((p) => p.familyId === other.family)).toBe(false);
    }));

  it('finds families by name and filter, and lists one queue of exceptions', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`insert into public.credit_refund_requests
          (org_id, billing_account_id, currency, amount_minor, origin, requested_by_kind, requested_by_account_id)
        values (${ids.org}::uuid, ${ids.account}::uuid, 'USD', 500, 'staff', 'staff', ${ids.staff}::uuid)`;

      const all = await service.searchFamilies('auth-user', ids.org, { q: 'river' }, NOW);
      expect(all.families).toEqual([
        expect.objectContaining({
          familyId: ids.family,
          flags: ['past_due', 'refund_requested', 'reconciliation_needed'],
        }),
      ]);
      expect(
        (await service.searchFamilies('auth-user', ids.org, { filter: 'disputed' }, NOW))
          .families,
      ).toEqual([]);
      expect(
        (await service.searchFamilies('auth-user', ids.org, { q: 'Elsewhere' }, NOW))
          .families,
      ).toEqual([]);

      const queue = await service.exceptionQueue('auth-user', ids.org, NOW);
      expect(queue.counts).toEqual({
        bill_past_due: 1,
        refund_requested: 1,
        payment_settlement_failed: 1,
      });
      expect(queue.exceptions.find((e) => e.kind === 'bill_past_due')).toMatchObject({
        sourceId: ids.document,
        amountMinor: 6000,
        familyStatus: 'Past due',
        nextActions: ['record_payment', 'resend_notice', 'void_document'],
      });
    }));

  it('shows one family in detail with documents, payments and refunds', () =>
    inRollback(async (service, _tx, ids, other) => {
      const detail = await service.familyDetail('auth-user', ids.org, ids.family);
      expect(detail.familyName).toBe('Rivera family');
      expect(detail.documents).toHaveLength(1);
      expect(detail.payments).toHaveLength(1);
      await expect(
        service.familyDetail('auth-user', ids.org, other.family),
      ).rejects.toThrow('Family not found');
    }));

  it('resends a document notice once per operation key, audited once', () =>
    inRollback(async (service, tx, ids, other) => {
      const first = await service.resendDocument(
        'auth-user',
        ids.org,
        ids.document,
        'resend:key-1',
      );
      const again = await service.resendDocument(
        'auth-user',
        ids.org,
        ids.document,
        'resend:key-1',
      );
      const next = await service.resendDocument(
        'auth-user',
        ids.org,
        ids.document,
        'resend:key-2',
      );
      expect([first.reason, again.reason, next.reason]).toEqual([
        'sent',
        'already_sent',
        'sent',
      ]);
      const [outbox] = await tx.$queryRaw<Array<{ count: bigint }>>`
        select count(*)::bigint as count from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like ${`billing_notice:${ids.document}:resend:%`}`;
      expect(Number(outbox!.count)).toBe(2);
      const audits = await billingAudit(tx).findMany({
        where: {
          orgId: ids.org,
          action: 'billing_document_resent',
          targetId: ids.document,
        },
      });
      expect(audits).toHaveLength(2);
      expect(audits[0]).toMatchObject({ actorKind: 'staff', actorId: ids.staff });
      await expect(
        service.resendDocument('auth-user', ids.org, other.document, 'resend:key-3'),
      ).rejects.toThrow('Document not found');
    }));

  it('renders a document PDF and reports with CSV-ready rows', () =>
    inRollback(async (service, _tx, ids) => {
      const pdf = await service.documentPdf('auth-user', ids.org, ids.document);
      expect(pdf.fileName).toBe('lessons-bill-1-2026-10.pdf');
      expect(pdf.content.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');

      const unpaid = await service.report('auth-user', ids.org, 'unpaid_by_age', {}, NOW);
      expect(unpaid.rows).toEqual([
        [
          'Rivera family',
          'lessons bill #1 (2026-10)',
          '2026-12-01',
          '1-30 days',
          'USD',
          60,
        ],
      ]);
      const collected = await service.report(
        'auth-user',
        ids.org,
        'collected',
        { from: '2026-12-01', to: '2026-12-08' },
        NOW,
      );
      expect(collected.rows).toHaveLength(1);
      for (const kind of ['refunds', 'unused_credit', 'revenue_margin'] as const) {
        const report = await service.report('auth-user', ids.org, kind, {}, NOW);
        expect(report.columns.length).toBeGreaterThan(0);
      }
    }));

  it('matches Stripe payouts to billing records', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`insert into public.org_payment_providers
          (org_id, provider, status, external_account_id, connection_method,
           api_key_secret_id, webhook_secret_id, api_key_hint, livemode)
        values (${ids.org}::uuid, 'stripe', 'restricted', 'acct_spec', 'api_key',
                gen_random_uuid(), gen_random_uuid(), 'rk_test_…spec', false)`;
      await tx.$executeRaw`insert into public.family_payments
          (org_id, billing_account_id, currency, provider, origin, quote_version, amount_minor, status, paid_at, stripe_account_id, stripe_payment_intent_id)
        values (${ids.org}::uuid, ${ids.account}::uuid, 'USD', 'stripe', 'checkout', ${QUOTE}, 2500, 'paid', '2026-12-02T00:00:00Z', 'acct_spec', 'pi_spec')`;
      listPayouts.mockResolvedValue([
        {
          id: 'po_spec',
          status: 'paid',
          arrivalDate: '2026-12-04',
          currency: 'USD',
          amountMinor: 2400,
          transactions: [
            {
              id: 'txn_a',
              type: 'payment',
              grossMinor: 2500,
              feeMinor: 100,
              netMinor: 2400,
              sourceId: 'pi_spec',
            },
            {
              id: 'txn_b',
              type: 'payment',
              grossMinor: 700,
              feeMinor: 0,
              netMinor: 700,
              sourceId: 'pi_other',
            },
          ],
        },
      ]);
      const result = await service.payouts('auth-user', ids.org, '2026-12', NOW);
      expect(listPayouts).toHaveBeenCalledWith({
        accountId: 'acct_spec',
        from: new Date('2026-12-01T00:00:00Z'),
        to: new Date('2027-01-01T00:00:00Z'),
      });
      expect(result.payouts[0]!.transactions.map((t) => [t.match, t.familyName])).toEqual(
        [
          ['matched', 'Rivera family'],
          ['not_in_billing', null],
        ],
      );

      listPayouts.mockRejectedValueOnce(new Error('Stripe down'));
      expect(await service.payouts('auth-user', ids.org, '2026-12', NOW)).toMatchObject({
        connected: true,
        error: expect.any(String),
        payouts: [],
      });
    }));
});
