/**
 * ADR-040 §9: the academy currency changes under Settings → General until the first
 * booking or payment. Against a real Postgres with the Supabase migrations applied:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest academy-currency.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { ensureBillingAccount } from './credit-ledger.repository';

jest.mock('./require-billing-staff', () => ({ requireBillingStaff: jest.fn() }));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({ loadOrgAccess: jest.fn() }));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};
const { loadOrgAccess } = jest.requireMock('@iconicedu/api/lib/auth/org-access') as {
  loadOrgAccess: jest.Mock;
};

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

describeDb('academy currency (database)', () => {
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
      service: BillingSettingsService,
      tx: Prisma.TransactionClient,
      ids: Awaited<ReturnType<typeof seed>>,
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
          loadOrgAccess.mockResolvedValue({ permissions: ['billing.settings'] });
          await run(
            new BillingSettingsService(scoped as unknown as PrismaService),
            tx,
            ids,
          );
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const currencies = (tx: Prisma.TransactionClient, org: string) =>
    tx.orgBillingSetting.findMany({
      where: { orgId: org },
      orderBy: { effectiveFrom: 'asc' },
      select: { currency: true },
    });

  it('moves every setting, and families that chose the old currency, to the new one', () =>
    inRollback(async (service, tx, ids) => {
      await expect(service.academyCurrency('auth', ids.org)).resolves.toEqual({
        currency: 'USD',
        locked: false,
        canChange: true,
      });
      // A family that chose the academy currency follows it; one in CAD keeps CAD.
      // Chosen yesterday: `now()` is fixed inside this one transaction.
      await tx.$executeRaw`insert into public.family_billing_currencies
        (org_id, family_id, currency, changed_by_kind, reason, created_by_account_id, created_at) values
        (${ids.org}::uuid, ${ids.family}::uuid, 'USD', 'staff', 'Chose it', ${ids.staff}::uuid, now() - interval '1 day'),
        (${ids.org}::uuid, ${ids.otherFamily}::uuid, 'CAD', 'staff', 'Chose it', ${ids.staff}::uuid, now() - interval '1 day')`;

      await expect(
        service.setAcademyCurrency('auth', ids.org, {
          currency: 'gbp',
          reason: ' UK academy ',
        }),
      ).resolves.toEqual({ currency: 'GBP', locked: false, canChange: true });

      await expect(currencies(tx, ids.org)).resolves.toEqual([
        { currency: 'GBP' },
        { currency: 'GBP' },
      ]);
      const latest = await tx.$queryRaw<Array<{ family_id: string; currency: string }>>`
        select distinct on (family_id) family_id, currency
          from public.family_billing_currencies where org_id = ${ids.org}::uuid
         order by family_id, created_at desc, id desc`;
      expect(
        Object.fromEntries(latest.map((row) => [row.family_id, row.currency])),
      ).toEqual({
        [ids.family]: 'GBP',
        [ids.otherFamily]: 'CAD',
      });
      const [audit] = await tx.$queryRaw<
        Array<{ reason: string; after_values: unknown }>
      >`
        select reason, after_values from public.audit_events
         where org_id = ${ids.org}::uuid and action = 'billing.academy_currency_changed'`;
      expect(audit).toEqual({
        reason: 'UK academy',
        after_values: { currency: 'GBP', settings: 2, families: 1 },
      });
    }));

  it('is read-only from the first family credit account, and for staff without billing settings', () =>
    inRollback(async (service, tx, ids) => {
      loadOrgAccess.mockResolvedValue({ permissions: ['billing.view'] });
      await expect(service.academyCurrency('auth', ids.org)).resolves.toMatchObject({
        locked: false,
        canChange: false,
      });
      loadOrgAccess.mockResolvedValue({ permissions: [] });
      await expect(service.academyCurrency('auth', ids.org)).rejects.toThrow(
        'Staff access required',
      );

      loadOrgAccess.mockResolvedValue({ permissions: ['billing.settings'] });
      await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await expect(service.academyCurrency('auth', ids.org)).resolves.toEqual({
        currency: 'USD',
        locked: true,
        canChange: false,
      });
      await expect(
        service.setAcademyCurrency('auth', ids.org, {
          currency: 'GBP',
          reason: 'Too late',
        }),
      ).rejects.toThrow('after the first booking or payment');
      await expect(currencies(tx, ids.org)).resolves.toEqual([
        { currency: 'USD' },
        { currency: 'USD' },
      ]);
    }));

  it('needs billing set up first, and a real currency', () =>
    inRollback(async (service, tx, ids) => {
      await expect(
        service.setAcademyCurrency('auth', ids.org, { currency: 'XYZ', reason: 'Nope' }),
      ).rejects.toThrow('Unknown currency');
      await tx.$executeRaw`delete from public.org_billing_settings where org_id = ${ids.org}::uuid`;
      await expect(service.academyCurrency('auth', ids.org)).resolves.toEqual({
        currency: null,
        locked: false,
        canChange: false,
      });
      await expect(
        service.setAcademyCurrency('auth', ids.org, { currency: 'GBP', reason: 'First' }),
      ).rejects.toThrow('Set up billing');
    }));
});

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    otherFamily: randomUUID(),
    staff: randomUUID(),
  };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Academy currency spec', ${'academy-currency-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values
    (${ids.family}::uuid, ${ids.org}::uuid, 'Family'), (${ids.otherFamily}::uuid, ${ids.org}::uuid, 'Other family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid),
           (${ids.org}::uuid, '2999-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  return ids;
}
