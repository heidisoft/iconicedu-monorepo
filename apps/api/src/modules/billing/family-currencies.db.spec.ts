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
import { FamilyCurrencyRequestsService } from './family-currency-requests.service';
import { readBillingStaffProfileIds } from './tutor-rate-notices';
import {
  familyBillingCurrency,
  familyPricingFor,
  assertFamilyCurrencyAvailable,
  familyWaitingFor,
  setFamilyCurrencyAtSignUp,
} from './family-currency';

jest.mock('./tutor-rate-notices', () => ({ readBillingStaffProfileIds: jest.fn() }));
jest.mock('./require-billing-staff', () => ({ requireBillingStaff: jest.fn() }));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};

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
    inRollback(async (service, tx, ids) => {
      const usdPricing = () =>
        familyPricingFor(tx, {
          orgId: ids.org,
          currency: 'USD',
          academyCurrency: 'USD',
          lessonDates: [],
          now: new Date(),
        });
      // Academy-currency prices round up to a whole dollar by default (ADR-035).
      await expect(usdPricing()).resolves.toEqual({
        currency: 'USD',
        roundingStepMinor: 100,
      });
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
        tutorCounts: {},
        currencies: [
          expect.objectContaining({ currency: 'USD', academy: true, familyCount: 1 }),
          expect.objectContaining({
            currency: 'AUD',
            roundingStepMinor: 100,
            familyCount: 0,
          }),
          expect.objectContaining({
            currency: 'LKR',
            roundingStepMinor: 5000,
            roundingStepIsDefault: true,
          }),
        ],
        review: [],
      });
      await expect(
        service.publish('auth', ids.org, {
          currency: 'USD',
          enabled: false,
          roundingStepMinor: null,
          reason: 'No',
        }),
      ).rejects.toThrow('always enabled');
      // Staff may still set the academy currency's step: USD prices in fives.
      await service.publish('auth', ids.org, {
        currency: 'USD',
        enabled: true,
        roundingStepMinor: 500,
        reason: 'Prices in fives',
      });
      await expect(service.overview('auth', ids.org)).resolves.toMatchObject({
        currencies: [
          {
            currency: 'USD',
            academy: true,
            enabled: true,
            roundingStepMinor: 500,
            roundingStepIsDefault: false,
          },
          { currency: 'AUD' },
          { currency: 'LKR' },
        ],
      });
      await expect(usdPricing()).resolves.toEqual({
        currency: 'USD',
        roundingStepMinor: 500,
      });
    }));

  it('counts active tutors by the currency they are paid in this month', () =>
    inRollback(async (service, tx, ids) => {
      const tutor = async (status = 'active') => {
        const account = randomUUID();
        const profile = randomUUID();
        await tx.$executeRaw`insert into public.accounts (id, org_id, status) values (${account}::uuid, ${ids.org}::uuid, ${status})`;
        await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values (${profile}::uuid, ${ids.org}::uuid, ${account}::uuid, 'educator')`;
        await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${profile}::uuid, ${ids.org}::uuid)`;
        return profile;
      };
      const payIn = (profile: string, currency: string, month: string) =>
        tx.$executeRaw`insert into public.tutor_pay_currencies
          (org_id, tutor_profile_id, currency, effective_month, reason, created_by_account_id)
          values (${ids.org}::uuid, ${profile}::uuid, ${currency}, ${month}::date, 'Spec', ${ids.staff}::uuid)`;
      await tutor(); // No pay currency of their own: the academy's.
      await payIn(await tutor(), 'LKR', '2026-01-01');
      await payIn(await tutor(), 'LKR', '2026-01-01');
      // Paid in AUD only from a month that hasn't started: still USD now.
      await payIn(await tutor(), 'AUD', '2999-01-01');
      // Suspended tutors aren't counted.
      await payIn(await tutor('suspended'), 'LKR', '2026-01-01');
      await expect(service.overview('auth', ids.org)).resolves.toMatchObject({
        tutorCounts: { USD: 2, LKR: 2 },
      });
    }));

  it('defaults a new family to its guardian’s country currency once the academy enables it', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`update public.profiles set country_code = 'AU' where id = ${ids.guardianProfile}::uuid`;
      const rows = () =>
        tx.familyBillingCurrency.findMany({
          where: { orgId: ids.org, familyId: ids.family },
          select: { currency: true, changedByKind: true, createdByAccountId: true },
        });
      // AUD isn't enabled yet: the academy currency, and nothing is recorded.
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ currency: 'USD' });
      expect(await rows()).toEqual([]);

      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Australian families',
      });
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ currency: 'AUD' });
      await expect(
        familyBillingCurrency(tx, {
          orgId: ids.org,
          familyId: ids.family,
          academyCurrency: 'USD',
        }),
      ).resolves.toBe('AUD');
      // Recorded once, as the guardian's country, so it stays put.
      expect(await rows()).toEqual([
        { currency: 'AUD', changedByKind: 'country', createdByAccountId: ids.guardian },
      ]);
      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: false,
        roundingStepMinor: null,
        reason: 'No more new AUD families',
      });
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ currency: 'AUD' });
    }));

  it('starts a new family in its guardian’s preferred currency before their country’s', () =>
    inRollback(async (service, tx, ids) => {
      for (const [currency, regional] of [
        ['AUD', false],
        ['GBP', false],
        ['LKR', true],
      ] as const)
        await service.publish('auth', ids.org, {
          currency,
          enabled: true,
          regional,
          roundingStepMinor: null,
          reason: 'Families abroad',
        });
      const setProfile = (preferred: string | null, country: string) =>
        tx.$executeRaw`update public.profiles set preferred_currency = ${preferred}, country_code = ${country} where id = ${ids.guardianProfile}::uuid`;
      const resolve = () =>
        familyBillingCurrency(tx, {
          orgId: ids.org,
          familyId: ids.family,
          academyCurrency: 'USD',
        });
      const rows = () =>
        tx.familyBillingCurrency.findMany({
          where: { orgId: ids.org, familyId: ids.family },
          select: { currency: true, changedByKind: true },
        });

      // A preference the family can't use yet waits; their country never replaces it.
      const waiting = () =>
        familyWaitingFor(tx, {
          orgId: ids.org,
          familyId: ids.family,
          academyCurrency: 'USD',
        });
      await setProfile('LKR', 'AU');
      await expect(resolve()).resolves.toBe('USD');
      await expect(waiting()).resolves.toEqual({ currency: 'LKR', regional: true });
      await setProfile('CHF', 'AU');
      await expect(waiting()).resolves.toEqual({ currency: 'CHF', regional: false });
      expect(await rows()).toEqual([]);

      // With no preference, the country decides.
      await setProfile(null, 'AU');
      await expect(waiting()).resolves.toBeNull();
      await expect(resolve()).resolves.toBe('AUD');
      expect(await rows()).toEqual([{ currency: 'AUD', changedByKind: 'country' }]);

      await tx.familyBillingCurrency.deleteMany({
        where: { orgId: ids.org, familyId: ids.family },
      });
      // An academy-currency preference beats the country, with nothing to record.
      await setProfile('USD', 'AU');
      await expect(resolve()).resolves.toBe('USD');
      expect(await rows()).toEqual([]);

      // Any other enabled preference is the guardian's own choice.
      await setProfile('GBP', 'AU');
      await expect(resolve()).resolves.toBe('GBP');
      expect(await rows()).toEqual([{ currency: 'GBP', changedByKind: 'guardian' }]);
    }));

  it('records the country currency when sign-up creates the family', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`update public.profiles set country_code = 'AU' where id = ${ids.guardianProfile}::uuid`;
      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Australian families',
      });
      await expect(
        setFamilyCurrencyAtSignUp(tx, {
          orgId: ids.org,
          familyId: ids.family,
          now: new Date(),
        }),
      ).resolves.toBe('AUD');
      expect(
        await tx.familyBillingCurrency.findMany({
          where: { orgId: ids.org, familyId: ids.family },
          select: { currency: true, changedByKind: true },
        }),
      ).toEqual([{ currency: 'AUD', changedByKind: 'country' }]);
      // Signing up again (a second child) records nothing more.
      await setFamilyCurrencyAtSignUp(tx, {
        orgId: ids.org,
        familyId: ids.family,
        now: new Date(),
      });
      expect(
        await tx.familyBillingCurrency.count({
          where: { orgId: ids.org, familyId: ids.family },
        }),
      ).toBe(1);
      // Without billing settings there is no academy currency yet: nothing to do.
      await tx.$executeRaw`delete from public.org_billing_settings where org_id = ${ids.org}::uuid`;
      await expect(
        setFamilyCurrencyAtSignUp(tx, {
          orgId: ids.org,
          familyId: ids.family,
          now: new Date(),
        }),
      ).resolves.toBeNull();
    }));

  it('keeps a family waiting for its currency out of booking until it is settled (ADR-043 §3)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`update public.profiles set preferred_currency = 'LKR', country_code = 'LK' where id = ${ids.guardianProfile}::uuid`;
      const family = {
        orgId: ids.org,
        familyId: ids.family,
        academyCurrency: 'USD',
      };
      const refused = (forStaff: boolean) =>
        assertFamilyCurrencyAvailable(tx, { ...family, forStaff });
      await expect(refused(false)).rejects.toMatchObject({
        response: {
          code: 'family_currency_unavailable',
          currency: 'LKR',
          message: expect.stringContaining('You can request a class now'),
        },
      });
      await expect(refused(true)).rejects.toMatchObject({
        response: { message: expect.stringContaining('Choose their billing currency') },
      });
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({
        currency: 'USD',
        waitingFor: { currency: 'LKR', regional: false },
      });

      // Choosing the academy's currency settles it too, though it was the fallback.
      await service.setByStaff('auth', ids.org, ids.family, {
        currency: 'USD',
        reason: 'Agreed by phone',
      });
      await expect(refused(false)).resolves.toBeUndefined();

      // Or staff offer it.
      await tx.familyBillingCurrency.deleteMany({
        where: { orgId: ids.org, familyId: ids.family },
      });
      await expect(familyWaitingFor(tx, family)).resolves.not.toBeNull();
      const offer = (regional: boolean) =>
        service.publish('auth', ids.org, {
          currency: 'LKR',
          enabled: true,
          roundingStepMinor: null,
          regional,
          reason: 'Sri Lankan families',
        });
      await offer(false);
      await expect(familyWaitingFor(tx, family)).resolves.toBeNull();
      await expect(familyBillingCurrency(tx, family)).resolves.toBe('LKR');

      // Or, when it is regional, they save a card from a country that uses it. Opening an
      // account for the card isn't a payment, so it doesn't settle on the academy's.
      await tx.familyBillingCurrency.deleteMany({
        where: { orgId: ids.org, familyId: ids.family },
      });
      await offer(true);
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await expect(familyWaitingFor(tx, family)).resolves.toEqual({
        currency: 'LKR',
        regional: true,
      });
      await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_spec',
          stripeCustomerId: 'cus_spec',
          stripePaymentMethodId: 'pm_LK',
          status: 'removed',
          cardCountry: 'LK',
        },
      });
      await expect(familyWaitingFor(tx, family)).resolves.toBeNull();
      await expect(familyBillingCurrency(tx, family)).resolves.toBe('LKR');
    }));

  it('tells staff and opens a case once when a parent asks for a currency that isn’t offered', () =>
    inRollback(async (service, tx, ids) => {
      const open = jest.fn().mockResolvedValue(true);
      const requests = new FamilyCurrencyRequestsService(
        tx as unknown as PrismaService,
        { open } as never,
      );
      const choose = (currency: string | null, authUserId = ids.guardianAuth) =>
        requests.chosen({
          authUserId,
          accessToken: 'token',
          profileId: ids.guardianProfile,
          currency,
        });
      const prefer = (currency: string) =>
        tx.$executeRaw`update public.profiles set preferred_currency = ${currency} where id = ${ids.guardianProfile}::uuid`;
      const notices = () =>
        tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
          select payload from public.event_outbox
           where org_id = ${ids.org}::uuid and dedupe_key like 'family_currency:%'`;
      jest.mocked(readBillingStaffProfileIds).mockResolvedValue([randomUUID()]);

      await prefer('USD');
      await expect(choose('USD')).resolves.toBeNull();
      await expect(choose(null)).resolves.toBeNull();
      await prefer('LKR');
      // Someone else's save says nothing about what the parent wants.
      await expect(choose('LKR', randomUUID())).resolves.toBeNull();
      expect(open).not.toHaveBeenCalled();

      const answer = { currency: 'LKR', regional: false };
      await expect(choose('LKR')).resolves.toEqual(answer);
      await expect(choose('LKR')).resolves.toEqual(answer);
      expect(open).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'billing',
          profileId: ids.guardianProfile,
          content: expect.stringContaining('I’d like to pay in LKR'),
        }),
      );
      const [notice, ...more] = await notices();
      expect(more).toEqual([]);
      expect(notice!.payload).toMatchObject({
        verb: 'billing.family_currency.unavailable',
        currency: 'LKR',
      });

      // A family already billed in another currency isn't waiting: nobody is told.
      await service.setByStaff('auth', ids.org, ids.family, {
        currency: 'USD',
        reason: 'Agreed by phone',
      });
      await prefer('CHF');
      await expect(choose('CHF')).resolves.toBeNull();
      expect(open).toHaveBeenCalledTimes(1);
    }));

  it('lets a guardian choose a regional currency only with a card from a country using it', () =>
    inRollback(async (service, tx, ids) => {
      await service.publish('auth', ids.org, {
        currency: 'LKR',
        enabled: true,
        roundingStepMinor: null,
        regional: true,
        reason: 'Sri Lankan prices',
      });
      // The country alone doesn't unlock it, at sign-up or by choice.
      await tx.$executeRaw`update public.profiles set country_code = 'LK' where id = ${ids.guardianProfile}::uuid`;
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({
        currency: 'USD',
        options: ['USD', 'LKR'],
        cardRequired: ['LKR'],
      });
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'LKR' }),
      ).rejects.toMatchObject({
        response: { code: 'currency_needs_matching_card' },
      });
      // A US card doesn't either; a Sri Lankan one does.
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const card = (country: string) =>
        tx.familyPaymentMethod.create({
          data: {
            orgId: ids.org,
            billingAccountId: account.id,
            currency: 'USD',
            provider: 'stripe',
            stripeAccountId: 'acct_spec',
            stripeCustomerId: 'cus_spec',
            stripePaymentMethodId: `pm_${country}`,
            status: 'removed',
            cardCountry: country,
          },
        });
      await card('US');
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'LKR' }),
      ).rejects.toMatchObject({ response: { code: 'currency_needs_matching_card' } });
      await card('LK');
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ cardRequired: [] });
      await expect(
        service.setByGuardian(ids.guardianAuth, ids.org, ids.family, { currency: 'LKR' }),
      ).resolves.toMatchObject({ currency: 'LKR' });
    }));

  it('lists families billed in a currency their country and cards do not use', () =>
    inRollback(async (service, tx, ids) => {
      await service.publish('auth', ids.org, {
        currency: 'LKR',
        enabled: true,
        roundingStepMinor: null,
        regional: true,
        reason: 'Sri Lankan prices',
      });
      // Publishing again without `regional` keeps it.
      await service.publish('auth', ids.org, {
        currency: 'LKR',
        enabled: true,
        roundingStepMinor: 10000,
        reason: 'Round to LKR 100',
      });
      await tx.$executeRaw`update public.profiles set country_code = 'US' where id = ${ids.guardianProfile}::uuid`;
      await service.setByStaff('auth', ids.org, ids.family, {
        currency: 'LKR',
        reason: 'Paying for a cousin in Colombo',
      });
      const overview = await service.overview('auth', ids.org);
      expect(overview.currencies).toEqual([
        expect.objectContaining({ currency: 'USD', regional: false }),
        expect.objectContaining({
          currency: 'LKR',
          regional: true,
          roundingStepMinor: 10000,
        }),
      ]);
      expect(overview.review).toEqual([
        {
          familyId: ids.family,
          familyName: 'Family',
          currency: 'LKR',
          regional: true,
          profileCountry: 'US',
          cardCountries: [],
        },
      ]);
      // A guardian in Sri Lanka is no longer listed.
      await tx.$executeRaw`update public.profiles set country_code = 'LK' where id = ${ids.guardianProfile}::uuid`;
      await expect(service.overview('auth', ids.org)).resolves.toMatchObject({
        review: [],
      });
      await expect(
        service.publish('auth', ids.org, {
          currency: 'USD',
          enabled: true,
          roundingStepMinor: null,
          regional: true,
          reason: 'No',
        }),
      ).rejects.toThrow('cannot be regional');
    }));

  it('keeps a family that already has a billing account in its currency', () =>
    inRollback(async (service, tx, ids) => {
      await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await tx.$executeRaw`update public.profiles set country_code = 'AU' where id = ${ids.guardianProfile}::uuid`;
      await service.publish('auth', ids.org, {
        currency: 'AUD',
        enabled: true,
        roundingStepMinor: null,
        reason: 'Australian families',
      });
      await expect(
        service.forGuardian(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ currency: 'USD' });
      expect(
        await tx.familyBillingCurrency.count({
          where: { orgId: ids.org, familyId: ids.family },
        }),
      ).toBe(0);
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
        }),
      ).resolves.toBe('AUD');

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
