/**
 * ADR-035 phase 3: the currencies families pay in, against a real Postgres
 * with the Supabase migrations applied. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest family-currencies.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { ensureBillingAccount } from './credit-ledger.repository';
import { FamilyCurrenciesService } from './family-currencies.service';
import { familyBillingCurrency } from './family-currency';

jest.mock('./require-billing-staff', () => ({ requireBillingStaff: jest.fn() }));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};
const mockCurrenciesFlag = jest.fn();
jest.mock('./family-currency', () => ({
  ...jest.requireActual('./family-currency'),
  familyCurrenciesFlagOn: () => mockCurrenciesFlag(),
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

describeDb('family currencies (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => {
    jest.clearAllMocks();
    mockCurrenciesFlag.mockResolvedValue(true);
  });

  async function inRollback(
    run: (
      service: FamilyCurrenciesService,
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
          await run(
            new FamilyCurrenciesService(scoped as unknown as PrismaService),
            tx,
            ids,
          );
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('lists the academy currency and the ones staff enable, with their rounding steps', () =>
    inRollback(async (service, _tx, ids) => {
      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Australian families',
      });
      await service.publish('auth', ids.org, {
        currency: 'LKR',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Sri Lankan families',
      });
      await expect(service.overview('auth', ids.org)).resolves.toEqual({
        academyCurrency: 'USD',
        currencies: [
          expect.objectContaining({ currency: 'USD', academy: true, familyCount: 1 }),
          expect.objectContaining({
            currency: 'AUD',
            roundingStepMinor: 50,
            familyCount: 0,
          }),
          expect.objectContaining({
            currency: 'LKR',
            roundingStepMinor: 5000,
            roundingStepIsDefault: true,
          }),
        ],
      });
      await expect(
        service.publish('auth', ids.org, {
          currency: 'USD',
          enabled: false,
          roundingStepMinor: null,
          reason: 'No',
        }),
      ).rejects.toThrow('always enabled');
    }));

  it('lets a guardian choose an enabled currency only while nothing is priced in the old one', () =>
    inRollback(async (service, tx, ids) => {
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'AUD' }),
      ).rejects.toThrow('cannot pay in that currency');
      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Australian families',
      });
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'AUD' }),
      ).resolves.toMatchObject({
        currency: 'AUD',
        options: ['USD', 'AUD'],
        blockedBy: [],
      });
      await expect(
        familyBillingCurrency(tx, {
          orgId: ids.org,
          familyId: ids.family,
          academyCurrency: 'USD',
          flagOn: true,
        }),
      ).resolves.toBe('AUD');
      // With the flag off, every family is billed in the academy currency.
      await expect(
        familyBillingCurrency(tx, {
          orgId: ids.org,
          familyId: ids.family,
          academyCurrency: 'USD',
          flagOn: false,
        }),
      ).resolves.toBe('USD');

      // An unpaid AUD bill stops the guardian, but staff can still move the family.
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'AUD',
      });
      await tx.$executeRaw`
        insert into public.billing_documents (org_id, billing_account_id, currency, kind, period_month,
          status, number, issued_at, due_date, subtotal_minor, total_due_minor, generation_key)
        values (${ids.org}::uuid, ${account.id}::uuid, 'AUD', 'lessons_bill', '2027-01-01',
          'issued', 1, now(), '2027-01-20', 4500, 4500, ${'spec-' + ids.org})
      `;
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'USD' }),
      ).rejects.toMatchObject({
        response: { code: 'currency_change_blocked', blockedBy: ['unpaid_bill'] },
      });
      await expect(
        service.setByStaff('auth', ids.org, ids.family, { currency: 'USD' }),
      ).rejects.toThrow('reason is required');
      await expect(
        service.setByStaff('auth', ids.org, ids.family, {
          currency: 'USD',
          reason: 'Family moved back to the US',
        }),
      ).resolves.toMatchObject({ currency: 'USD', blockedBy: ['unpaid_bill'] });
      const audits = await tx.auditEvent.findMany({
        where: { orgId: ids.org, action: 'billing.family_currency_changed' },
      });
      expect(audits).toHaveLength(1);
    }));

  it('is refused while the flag is off', () =>
    inRollback(async (service, _tx, ids) => {
      mockCurrenciesFlag.mockResolvedValue(false);
      await expect(service.overview('auth', ids.org)).rejects.toThrow('not available');
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'AUD' }),
      ).rejects.toThrow('not available');
    }));
});

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    family: randomUUID(),
    staff: randomUUID(),
    guardian: randomUUID(),
    guardianAuth: randomUUID(),
    guardianProfile: randomUUID(),
    learnerAccount: randomUUID(),
  };
  await tx.$executeRaw`insert into auth.users (id, email) values (${ids.guardianAuth}::uuid, ${ids.guardianAuth + '@example.invalid'})`;
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Currency spec', ${'currency-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status) values (${ids.guardian}::uuid, ${ids.org}::uuid, ${ids.guardianAuth}::uuid, 'active')`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.guardianProfile}::uuid, ${ids.org}::uuid, ${ids.guardian}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  return ids;
}
