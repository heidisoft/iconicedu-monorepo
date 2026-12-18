/**
 * ADR-026 step 2c against a real Postgres with the Supabase migrations applied:
 * a tutor asks for their pay at sign-up and staff approve or decline it. Opt
 * in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest tutor-pay-requests.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingPricingService } from './billing-pricing.service';
import { TutorPayRequestsService } from './tutor-pay-requests.service';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

type Fixture = Awaited<ReturnType<typeof seed>>;

// Approval dates: today is in December 2037, so January 2038 is a later month.
const NOW = new Date('2037-12-10T12:00:00.000Z');

describeDb('tutor pay requests (database)', () => {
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
      services: { requests: TutorPayRequestsService; pricing: BillingPricingService },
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
          const requests = new TutorPayRequestsService(scoped);
          jest
            .spyOn(
              requests as unknown as {
                requireTutor: () => Promise<{ profileId: string; accountId: string }>;
              },
              'requireTutor',
            )
            .mockResolvedValue({ profileId: ids.tutor, accountId: ids.tutorAccount });
          await run({ requests, pricing: new BillingPricingService(scoped) }, tx, ids);
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const lkr2000 = { currency: 'LKR', hourlyRateMinor: 200_000 };

  it('keeps one waiting request per tutor, and tells billing staff', () =>
    inRollback(async ({ requests }, tx, ids) => {
      const first = await requests.submit('auth', ids.org, {
        ...lkr2000,
        note: 'Colombo',
      });
      const second = await requests.submit('auth', ids.org, {
        currency: 'lkr',
        hourlyRateMinor: 250_000,
      });
      expect(second).toMatchObject({
        status: 'pending',
        currency: 'LKR',
        hourlyRateMinor: 250_000,
        billingCurrency: 'USD',
      });
      expect(
        await tx.tutorPayRequest.findUniqueOrThrow({ where: { id: first.id } }),
      ).toMatchObject({ status: 'replaced' });
      await expect(requests.own('auth', ids.org)).resolves.toMatchObject({
        id: second.id,
      });
      const pending = await requests.listPending('auth', ids.org);
      expect(pending).toEqual([
        expect.objectContaining({ id: second.id, tutorDisplayName: 'Nimal' }),
      ]);
      const outbox = await tx.$queryRaw<
        Array<{ payload: { verb: string; recipientProfileIds: string[] } }>
      >`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'tutor_pay_request:%'
         order by created_at
      `;
      expect(outbox.map((row) => row.payload.verb)).toEqual([
        'billing.tutor_pay_request.submitted',
        'billing.tutor_pay_request.submitted',
      ]);
      expect(outbox[0]!.payload.recipientProfileIds).toEqual([ids.staffProfile]);
    }));

  it('approves at the amount staff settle on: pay currency and a rate in each subject', () =>
    inRollback(async ({ requests, pricing }, tx, ids) => {
      const asked = await requests.submit('auth', ids.org, lkr2000);
      const result = await requests.approve(
        'auth',
        ids.org,
        asked.id,
        {
          currency: 'LKR',
          hourlyRateMinor: 180_000,
          effectiveMonth: '2038-01',
          reason: 'Agreed on the call',
        },
        NOW,
      );
      // Algebra lessons are 60 minutes, Biology 45.
      expect(result.rates).toEqual([
        { subjectId: ids.algebra, subject: 'Algebra', amount: 180_000 },
        { subjectId: ids.biology, subject: 'Biology', amount: 135_000 },
      ]);
      expect(result.needsFamilyPrice).toBe(true);
      expect(result.request).toMatchObject({
        status: 'approved',
        approvedCurrency: 'LKR',
        approvedHourlyRateMinor: 180_000,
        approvedEffectiveMonth: '2038-01',
      });
      const payCurrency = await tx.tutorPayCurrency.findFirstOrThrow({
        where: { orgId: ids.org, tutorProfileId: ids.tutor },
      });
      expect(payCurrency.currency).toBe('LKR');
      expect(payCurrency.effectiveMonth.toISOString().slice(0, 10)).toBe('2038-01-01');
      const rates = await tx.tutoringPricingSetting.findMany({
        where: { orgId: ids.org, tutorProfileId: ids.tutor, kind: 'tutor_rate' },
        orderBy: { amount: 'asc' },
      });
      expect(
        rates.map((rate) => [rate.currency, rate.amount, Boolean(rate.approvedAt)]),
      ).toEqual([
        ['LKR', 135_000, true],
        ['LKR', 180_000, true],
      ]);
      expect(rates[0]!.effectiveFrom.toISOString().slice(0, 10)).toBe('2038-01-01');
      expect(
        await tx.billingAuditEvent.count({
          where: {
            orgId: ids.org,
            action: 'tutor_pay_request_approved',
            targetId: asked.id,
          },
        }),
      ).toBe(1);
      const [notice] = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key = ${`tutor_pay_request:${asked.id}:approved`}
      `;
      expect(notice!.payload).toMatchObject({
        verb: 'billing.tutor_pay_request.approved',
        recipientProfileIds: [ids.tutor],
        amountMinor: 180_000,
        currency: 'LKR',
        effectiveFrom: '2038-01-01',
      });

      // Staff see the decision on the tutor's Rates tab.
      const view = await pricing.listTutorRates(
        'auth',
        ids.org,
        ids.tutor,
        undefined,
        '2037-12-10',
      );
      expect(view.payRequest).toMatchObject({ id: asked.id, status: 'approved' });

      await expect(
        requests.decline('auth', ids.org, asked.id, { reason: 'x' }, NOW),
      ).rejects.toThrow('already approved');
    }));

  it('adds no pay currency when the tutor is paid in the billing currency', () =>
    inRollback(async ({ requests }, tx, ids) => {
      const asked = await requests.submit('auth', ids.org, {
        currency: 'USD',
        hourlyRateMinor: 4000,
      });
      const result = await requests.approve(
        'auth',
        ids.org,
        asked.id,
        {
          currency: 'USD',
          hourlyRateMinor: 4000,
          effectiveMonth: '2037-12',
          reason: 'As asked',
        },
        NOW,
      );
      expect(result.needsFamilyPrice).toBe(false);
      expect(await tx.tutorPayCurrency.count({ where: { orgId: ids.org } })).toBe(0);
      // This month's rates start today, not on the 1st.
      const rate = await tx.tutoringPricingSetting.findFirstOrThrow({
        where: { orgId: ids.org, tutorProfileId: ids.tutor, subjectId: ids.algebra },
      });
      expect(rate.effectiveFrom.toISOString().slice(0, 10)).toBe('2037-12-10');
    }));

  it('declines with a reason the tutor sees, and refuses a past month', () =>
    inRollback(async ({ requests }, tx, ids) => {
      const asked = await requests.submit('auth', ids.org, lkr2000);
      await expect(
        requests.approve(
          'auth',
          ids.org,
          asked.id,
          { ...lkr2000, effectiveMonth: '2037-11', reason: 'x' },
          NOW,
        ),
      ).rejects.toThrow('this month or later');
      const declined = await requests.decline(
        'auth',
        ids.org,
        asked.id,
        { reason: 'Above the range for this subject' },
        NOW,
      );
      expect(declined).toMatchObject({
        status: 'declined',
        decisionReason: 'Above the range for this subject',
      });
      expect(
        await tx.tutoringPricingSetting.count({
          where: { orgId: ids.org, kind: 'tutor_rate' },
        }),
      ).toBe(0);
      const [notice] = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key = ${`tutor_pay_request:${asked.id}:declined`}
      `;
      expect(notice!.payload).toMatchObject({
        declineReason: 'Above the range for this subject',
        recipientProfileIds: [ids.tutor],
      });
    }));
});

async function seed(tx: Prisma.TransactionClient) {
  const ids = {
    org: randomUUID(),
    staff: randomUUID(),
    staffProfile: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    algebra: randomUUID(),
    biology: randomUUID(),
  };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Pay request spec', ${'pay-request-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator', 'Nimal'),
    (${ids.staffProfile}::uuid, ${ids.org}::uuid, ${ids.staff}::uuid, 'staff', 'Ops')`;
  await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.staff}::uuid`;
  await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key) values (${ids.org}::uuid, ${ids.staff}::uuid, 'owner')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
    values (${ids.org}::uuid, ${ids.tutor}::uuid, 'Algebra'), (${ids.org}::uuid, ${ids.tutor}::uuid, 'Biology')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2020-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values
    (${ids.algebra}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra'),
    (${ids.biology}::uuid, ${ids.org}::uuid, 'Biology', 'biology')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.org}::uuid, ${ids.algebra}::uuid, '2037-01-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid),
           (${ids.org}::uuid, ${ids.biology}::uuid, '2037-01-01', 45, 45, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  return ids;
}
