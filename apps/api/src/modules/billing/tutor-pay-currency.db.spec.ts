/**
 * ADR-026 step 2 against a real Postgres with the Supabase migrations applied:
 * a tutor paid in LKR while families are billed in USD. Opt in with a
 * disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest tutor-pay-currency.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingPricingService } from './billing-pricing.service';
import { ensureBillingAccount } from './credit-ledger.repository';
import { LessonChargesService } from './lesson-charges.service';
import { TutorEarningsService } from './tutor-earnings.service';
import { lockTutorPayAndNotify } from './tutor-pay.repository';
import { readEffectiveLessonQuotes } from './tutoring-pricing-reader';
import { readTutorPay } from './tutor-pay-fx';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('./require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock('./require-billing-staff') as {
  requireBillingStaff: jest.Mock;
};

// Staff who set prices (ADR-040 §3): who gets family prices is tested live.
beforeEach(() => {
  jest.spyOn(BillingPricingService.prototype, 'seesFamilyPrices').mockResolvedValue(true);
});

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

// 2038 has the calendar of 2027, and today is always before these lessons.
const FIRST = new Date('2038-01-05T17:00:00.000Z');
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

type Fixture = Awaited<ReturnType<typeof seed>>;

describeDb('tutors paid in their own currency (database)', () => {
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
      services: {
        charges: LessonChargesService;
        pricing: BillingPricingService;
        earnings: TutorEarningsService;
      },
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
          earnings.useOccurrenceLister(async () => []);
          jest
            .spyOn(
              earnings as unknown as { requireTutor: () => Promise<string> },
              'requireTutor',
            )
            .mockResolvedValue(ids.tutor);
          await run(
            { charges, pricing: new BillingPricingService(scoped), earnings },
            tx,
            ids,
          );
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const deliver = (tx: Prisma.TransactionClient, ids: Fixture, verifiedMinutes = 60) =>
    tx.lessonBillingResolution.create({
      data: {
        orgId: ids.org,
        enrollmentId: ids.enrollment,
        occurrenceKey: FIRST,
        decision: 'delivered',
        verifiedMinutes,
        actorAccountId: ids.staff,
        reason: 'Checked the recording',
        createdAt: minutesAfter(FIRST, 70),
      },
    });
  const scope = (ids: Fixture) => ({
    orgId: ids.org,
    enrollmentId: ids.enrollment,
    scheduleId: ids.schedule,
    occurrenceKey: FIRST,
  });
  const withdraw = (tx: Prisma.TransactionClient, ids: Fixture) =>
    tx.tutoringEnrollment.update({
      where: { id: ids.enrollment },
      data: { status: 'withdrawn' },
    });
  const charge = (tx: Prisma.TransactionClient, ids: Fixture) =>
    tx.lessonCharge.findFirstOrThrow({
      where: { orgId: ids.org, enrollmentId: ids.enrollment },
      orderBy: { version: 'desc' },
    });

  it('pays the tutor LKR 2,000 at the month’s locked rate and leaves the academy the rest of $15', () =>
    inRollback(async ({ charges }, tx, ids) => {
      await deliver(tx, ids);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      const row = await charge(tx, ids);
      // The booking estimated 300 LKR per USD; January locked the feed's 320.
      expect(row).toMatchObject({
        familyPriceMinor: 1500n,
        tutorPayCurrency: 'LKR',
        tutorPayLocalMinor: 200_000n,
        tutorPayMinor: 625n,
        marginMinor: 875n,
      });
      const rate = await tx.tutorPayFxRate.findUniqueOrThrow({
        where: { id: row.payFxRateId! },
      });
      expect(rate).toMatchObject({
        source: 'feed',
        payCurrency: 'LKR',
        billingCurrency: 'USD',
      });
      expect(rate.rate.toString()).toBe('320');
      expect(rate.periodMonth.toISOString().slice(0, 10)).toBe('2038-01-01');
    }));

  it('uses a rate staff set for the month, and refuses to change it once a charge used it', () =>
    inRollback(async ({ charges, pricing }, tx, ids) => {
      await pricing.publishPayFxRate('staff-auth', ids.org, {
        payCurrency: 'LKR',
        month: '2038-01',
        rate: '310.5',
        reason: 'Bank rate on the 1st',
      });
      expect(await pricing.listPayFxRates('staff-auth', ids.org, '2038-01')).toEqual([
        {
          payCurrency: 'LKR',
          billingCurrency: 'USD',
          month: '2038-01',
          rate: '310.5',
          source: 'staff',
          locked: false,
          todayRate: '320',
          tutorCount: 1,
        },
      ]);
      await deliver(tx, ids);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      // 2000.00 / 310.5 = 6.4412… so $6.44.
      expect(await charge(tx, ids)).toMatchObject({
        tutorPayMinor: 644n,
        marginMinor: 856n,
      });
      expect(
        (await pricing.listPayFxRates('staff-auth', ids.org, '2038-01'))[0],
      ).toMatchObject({ locked: true });
      await expect(
        pricing.publishPayFxRate('staff-auth', ids.org, {
          payCurrency: 'LKR',
          month: '2038-01',
          rate: '330',
          reason: 'Too late',
        }),
      ).rejects.toThrow('already used by lesson charges');
    }));

  it('refuses a charge that uses a rate a newer one replaced', () =>
    inRollback(async ({ charges }, tx, ids) => {
      await deliver(tx, ids);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      const [older, newer] = ['300', '301'].map((rate, index) =>
        tx.tutorPayFxRate.create({
          data: {
            orgId: ids.org,
            periodMonth: new Date('2038-02-01'),
            billingCurrency: 'USD',
            payCurrency: 'LKR',
            rate,
            source: 'feed',
            createdAt: new Date(Date.now() + index * 60_000),
          },
        }),
      );
      const replaced = await older!;
      await newer;
      await expect(
        tx.$executeRaw`insert into public.lesson_charges
          select (c).* from (
            select jsonb_populate_record(lc, jsonb_build_object(
              'id', gen_random_uuid(), 'version', lc.version + 1,
              'pay_fx_rate_id', ${replaced.id}::uuid)) as c
              from public.lesson_charges lc
             where lc.org_id = ${ids.org}::uuid
          ) copied`,
      ).rejects.toThrow(/was replaced for its month/);
    }));

  const quoteFor = async (
    tx: Prisma.TransactionClient,
    ids: Fixture,
    keep: (kind: string) => boolean = () => true,
  ) => {
    const pay = await readTutorPay(tx, {
      orgId: ids.org,
      tutorProfileId: ids.tutor,
      billingCurrency: 'USD',
      lessonDates: ['2038-01-05'],
      now: new Date(),
    });
    const quotes = await readEffectiveLessonQuotes(
      {
        findMany: async (args) =>
          (await tx.tutoringPricingSetting.findMany(args)).filter((row) =>
            keep(row.kind),
          ),
      },
      {
        orgId: ids.org,
        currency: 'USD',
        subjectId: ids.subject,
        qualifiedTutorProfileId: ids.tutor,
        quotedAt: new Date(),
        baseMinutes: 60,
        lessonMinutes: 60,
        pay,
      },
      ['2038-01-05'],
    );
    return quotes.get('2038-01-05')?.snapshot;
  };

  it('prices with the academy margin when there is no family price, rounded up to a whole dollar (ADR-035)', () =>
    inRollback(async (_services, tx, ids) => {
      // LKR 2,000 at today's 320 is $6.25; with the $5 margin $11.25, so $12.
      expect(
        await quoteFor(tx, ids, (kind) => kind !== 'tutor_family_price'),
      ).toMatchObject({
        marginSource: 'organization',
        tutorPayLocalMinor: 200_000,
        tutorPayMinor: 625,
        marginMinor: 575,
        familySubtotalMinor: 1200,
        payFx: { payCurrency: 'LKR', rate: '320' },
      });
    }));

  it('lets staff give the tutor their own margin, newer than their family price (ADR-027)', () =>
    inRollback(async ({ pricing }, _tx, ids) => {
      await pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
        currency: 'USD',
        method: 'plus_percent',
        amount: 1000,
        effectiveFrom: '2038-01-01',
        reason: 'Standard 10% for this tutor',
      });
      // 10% of $6.25 is $0.63, so $6.88, rounded up to $7.00.
      expect(await quoteFor(_tx, ids)).toMatchObject({
        marginSource: 'tutor_margin',
        tutorPayMinor: 625,
        marginMinor: 75,
        familySubtotalMinor: 700,
      });
      const rates = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        undefined,
        '2038-01-05',
      );
      expect(rates.familyPricing).toEqual({
        current: { method: 'plus_percent', amount: 1000, effectiveFrom: '2038-01-01' },
        upcoming: null,
      });
      expect(rates.subjects[0]).toMatchObject({
        familyPricing: { current: null, upcoming: null },
        hourlyPrice: { familyMinor: 700, source: 'tutor_margin' },
      });
      expect(
        await billingAudit(_tx).findFirst({
          where: { orgId: ids.org, action: 'tutor_margin_published' },
        }),
      ).toMatchObject({ reason: 'Standard 10% for this tutor' });

      // "None": a newer family price of 0 sends the tutor back to the academy margin.
      await pricing.publishTutorFamilyPricing('staff-auth', ids.org, ids.tutor, {
        currency: 'USD',
        method: 'none',
        amount: 0,
        effectiveFrom: '2038-01-02',
        reason: 'Back to academy pricing',
      });
      expect(await quoteFor(_tx, ids)).toMatchObject({
        marginSource: 'organization',
        familySubtotalMinor: 1200,
      });
    }));

  it('refuses a margin for one tutor without a fixed or percentage unit', () =>
    inRollback(async (_services, tx, ids) => {
      await expect(
        tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, tutor_profile_id, kind, currency, effective_from, amount)
          values (${ids.org}::uuid, ${ids.tutor}::uuid, 'tutor_margin', 'USD', '2038-01-01', 500)`,
      ).rejects.toThrow(/tutoring_pricing_settings_margin_unit/);
    }));

  it('prices with the tutor’s family price ahead of the academy margin', () =>
    inRollback(async (_services, tx, ids) => {
      const quote = async (withFamilyPrice: boolean) => {
        const pay = await readTutorPay(tx, {
          orgId: ids.org,
          tutorProfileId: ids.tutor,
          billingCurrency: 'USD',
          lessonDates: ['2038-01-05'],
          now: new Date(),
        });
        const quotes = await readEffectiveLessonQuotes(
          {
            findMany: async (args) =>
              (await tx.tutoringPricingSetting.findMany(args)).filter(
                (row) => withFamilyPrice || row.kind !== 'tutor_family_price',
              ),
          },
          {
            orgId: ids.org,
            currency: 'USD',
            subjectId: ids.subject,
            qualifiedTutorProfileId: ids.tutor,
            quotedAt: new Date(),
            baseMinutes: 60,
            lessonMinutes: 60,
            pay,
          },
          ['2038-01-05'],
        );
        return quotes.get('2038-01-05');
      };
      expect((await quote(false))?.snapshot).toMatchObject({
        marginSource: 'organization',
      });
      expect((await quote(true))?.snapshot).toMatchObject({
        familySubtotalMinor: 1500,
        tutorPayLocalMinor: 200_000,
        // January hasn't started yet, so this is an estimate at today's rate.
        payFx: { payCurrency: 'LKR', rate: '320' },
      });
    }));

  it('shows staff the LKR rates, the USD family price and the estimated hourly split', () =>
    inRollback(async ({ pricing }, tx, ids) => {
      // One family agreed $14 for this classroom, rising to $16 in March.
      await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, classroom_id, kind, currency, effective_from, amount)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, 'classroom_family_price', 'USD', '2037-12-01', 1400),
               (${ids.org}::uuid, ${ids.classroom}::uuid, 'classroom_family_price', 'USD', '2038-03-01', 1600)`;
      const rates = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        undefined,
        '2038-01-05',
      );
      expect(rates).toMatchObject({
        currency: 'LKR',
        billingCurrency: 'USD',
        familyPricing: { current: { method: 'fixed_rate', amount: 1500 } },
      });
      expect(rates.subjects[0]).toMatchObject({
        currentRate: { amountMinor: 200_000 },
        hourlyPrice: {
          familyMinor: 1500,
          tutorPayMinor: 625,
          marginMinor: 875,
          payCurrency: 'LKR',
          tutorPayLocalMinor: 200_000,
          rate: '320',
          rateEstimated: true,
        },
      });
      expect(rates.classrooms).toEqual([
        expect.objectContaining({
          classroomId: ids.classroom,
          familyPrice: {
            current: { amountMinor: 1400, effectiveFrom: '2037-12-01' },
            upcoming: { amountMinor: 1600, effectiveFrom: '2038-03-01' },
          },
        }),
      ]);
    }));

  it('shows the tutor LKR earnings, and staff the USD equivalent in the report and payroll', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await deliver(tx, ids);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      const now = new Date('2038-01-20T12:00:00Z');

      const mine = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(mine.periods).toHaveLength(1);
      expect(mine.periods[0]).toMatchObject({
        currency: 'LKR',
        totals: { earnedMinor: 200_000, payableMinor: 200_000 },
      });
      expect(mine.periods[0]!.billingTotals).toBeUndefined();

      const report = await earnings.report('auth', ids.org, '2038-01', now);
      expect(report.rows).toEqual([
        expect.objectContaining({
          tutorProfileId: ids.tutor,
          currency: 'LKR',
          totals: expect.objectContaining({ earnedMinor: 200_000 }),
          billingCurrency: 'USD',
          billingTotals: expect.objectContaining({ earnedMinor: 625 }),
        }),
      ]);
      const exported = await earnings.exportPayroll('auth', ids.org, '2038-01', now);
      expect(exported.csv).toContain(',200000,2000.00,USD,625,6.25');

      // Staff pay out in LKR, and the report matches it against the LKR row.
      await earnings.recordPayout('auth', ids.org, {
        tutorProfileId: ids.tutor,
        currency: 'LKR',
        amountMinor: 200_000,
        paidOn: '2038-02-01',
        method: 'bank_transfer',
        periodMonth: '2038-01',
      });
      const paid = await earnings.report('auth', ids.org, '2038-01', now);
      expect(paid.rows[0]!.paidOutMinor).toBe(200_000);
    }));

  it('keeps approved LKR pay fixed and shows a later change as an LKR adjustment', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await deliver(tx, ids);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const [document] = await tx.$queryRaw<Array<{ id: string }>>`
        insert into public.billing_documents
          (org_id, billing_account_id, currency, kind, period_month, subtotal_minor, total_due_minor, generation_key)
        values (${ids.org}::uuid, ${account.id}::uuid, 'USD', 'lessons_bill', '2038-01-01', 1500, 1500, 'spec-bill')
        returning id
      `;
      await lockTutorPayAndNotify(tx, document!.id);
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
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 400));
      const now = new Date('2038-01-20T12:00:00Z');
      const mine = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(mine.periods[0]!.payable[0]).toMatchObject({
        locked: true,
        payMinor: 200_000,
      });
      const report = await earnings.report('auth', ids.org, '2038-01', now);
      expect(report.rows[0]).toMatchObject({
        currency: 'LKR',
        totals: { earnedMinor: 200_000 },
        billingTotals: { earnedMinor: 625 },
      });
      // The correction was written today (the database clock), so it shows in this month.
      const [written] = await tx.$queryRaw<Array<{ month: string }>>`
        select to_char(now() at time zone 'UTC', 'YYYY-MM') as month`;
      const thisMonth = await earnings.report('auth', ids.org, written!.month, now);
      const tutorRow = thisMonth.rows.find((row) => row.tutorProfileId === ids.tutor);
      expect(tutorRow).toMatchObject({
        currency: 'LKR',
        totals: { adjustmentsMinor: -200_000 },
        billingTotals: { adjustmentsMinor: -625 },
      });
    }));

  it('stores a confirmed cover-up in LKR as well as USD', () =>
    inRollback(async ({ charges, earnings }, tx, ids) => {
      await deliver(tx, ids, 45);
      await charges.evaluate(scope(ids), minutesAfter(FIRST, 200));
      const cover = await tx.lessonCoverUp.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(cover.owedPayMinor).toBe(156n);
      const now = new Date('2038-01-20T12:00:00Z');
      const before = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(before.periods[0]!.totals).toMatchObject({
        earnedMinor: 150_000,
        pendingMinor: 50_000,
      });
      await earnings.resolveCoverUp(
        'auth',
        ids.org,
        cover.id,
        { action: 'confirm', reason: 'Taught on the 14th' },
        now,
      );
      expect(
        await tx.lessonCoverUp.findUniqueOrThrow({ where: { id: cover.id } }),
      ).toMatchObject({
        coveringPayMinor: 156n,
        coveringPayCurrency: 'LKR',
        coveringPayLocalMinor: 50_000n,
      });
      const after = await earnings.myEarnings('auth', ids.org, '2038-01', now);
      expect(after.periods).toHaveLength(1);
      expect(after.periods[0]!.totals).toMatchObject({
        earnedMinor: 200_000,
        pendingMinor: 0,
      });
    }));

  it('refuses a new pay currency while a family has the tutor booked', () =>
    inRollback(async ({ pricing }, tx, ids) => {
      // Why: a booking reads tutor rates approved by its quote, and after a switch
      // only in the new currency. An AUD rate approved after the booking is never
      // read, so the booked family's February lessons would have no price.
      await tx.$executeRaw`insert into public.tutor_pay_currencies (org_id, tutor_profile_id, currency, effective_month, reason, created_by_account_id)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, 'AUD', '2038-02-01', 'Moved', ${ids.staff}::uuid)`;
      await tx.$executeRaw`insert into public.tutoring_pricing_settings
          (org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, approved_at)
        values (${ids.org}::uuid, ${ids.subject}::uuid, ${ids.tutor}::uuid, 'tutor_rate', 'AUD', '2038-02-01', 2000, now() + interval '1 day')`;
      await tx.$executeRaw`update public.fx_rates set rates = '{"LKR": 320, "AUD": 1.5}'::jsonb where base_currency = 'USD'`;
      const february = async (quotedAt: Date) => {
        const pay = await readTutorPay(tx, {
          orgId: ids.org,
          tutorProfileId: ids.tutor,
          billingCurrency: 'USD',
          lessonDates: ['2038-02-02'],
          now: new Date(),
        });
        const quotes = await readEffectiveLessonQuotes(
          tx.tutoringPricingSetting,
          {
            orgId: ids.org,
            currency: 'USD',
            subjectId: ids.subject,
            qualifiedTutorProfileId: ids.tutor,
            quotedAt,
            baseMinutes: 60,
            lessonMinutes: 60,
            pay,
          },
          ['2038-02-02'],
        );
        return quotes.get('2038-02-02');
      };
      expect(await february(new Date())).toBeNull();
      expect(await february(new Date(Date.now() + 2 * 86_400_000))).not.toBeNull();

      await expect(
        pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
          currency: 'GBP',
          effectiveMonth: '2038-03',
          reason: 'Moved again',
        }),
      ).rejects.toThrow(
        "pay currency can't change while families have them booked (1 class active or paused)",
      );
      await withdraw(tx, ids);
      await expect(
        pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
          currency: 'GBP',
          effectiveMonth: '2038-03',
          reason: 'Moved again',
        }),
      ).resolves.toBeTruthy();
    }));

  it('refuses a new pay currency from a month a withdrawn class still had lessons in', () =>
    inRollback(async ({ pricing }, tx, ids) => {
      await withdraw(tx, ids);
      await tx.$executeRaw`insert into public.tutoring_enrollment_changes
          (org_id, enrollment_id, kind, effective_from, credit_choice, reason, actor_account_id, operation_key)
        values (${ids.org}::uuid, ${ids.enrollment}::uuid, 'withdrawal', '2038-03-15', 'keep',
          'Family moved', ${ids.staff}::uuid, 'withdrawal-spec')`;
      const from = (effectiveMonth: string) =>
        pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
          currency: 'AUD',
          effectiveMonth,
          reason: 'Moved',
        });
      // Lessons from 1 to 14 March fall in March and may not be charged yet.
      await expect(from('2038-03')).rejects.toThrow(
        '(1 class withdrawn after the new currency would start)',
      );
      await expect(from('2038-03')).rejects.toThrow('a month after the last withdrawal');
      await expect(from('2038-04')).resolves.toBeTruthy();
    }));

  it('refuses a new pay currency while a booking hold for the tutor is waiting', () =>
    inRollback(async ({ pricing }, tx, ids) => {
      await withdraw(tx, ids);
      await tx.$executeRaw`insert into public.booking_holds (org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
          subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
          status, expires_at, created_by_kind, created_by_account_id)
        values (${ids.org}::uuid, 'hold-waiting', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
          ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'b'.repeat(64)}, '{}',
          'held', now() + interval '1 hour', 'staff', ${ids.staff}::uuid)`;
      await expect(
        pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
          currency: 'AUD',
          effectiveMonth: '2038-03',
          reason: 'Moved',
        }),
      ).rejects.toThrow('(1 booking hold waiting)');
    }));

  it('sets a pay currency from this month or later, and audits it', () =>
    inRollback(async ({ pricing }, tx, ids) => {
      await expect(
        pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
          currency: 'AUD',
          effectiveMonth: '2020-01',
          reason: 'Moved',
        }),
      ).rejects.toThrow('this month or later');
      await withdraw(tx, ids);
      const row = await pricing.setTutorPayCurrency('staff-auth', ids.org, ids.tutor, {
        currency: 'aud',
        effectiveMonth: '2038-03',
        reason: 'Moved to Australia',
      });
      expect(
        await billingAudit(tx).findFirst({
          where: { orgId: ids.org, targetId: row!.id },
          select: { action: true, afterValues: true },
        }),
      ).toEqual({
        action: 'tutor_pay_currency_set',
        afterValues: {
          tutorProfileId: ids.tutor,
          currency: 'AUD',
          effectiveMonth: '2038-03',
        },
      });
      const rates = await pricing.listTutorRates(
        'staff-auth',
        ids.org,
        ids.tutor,
        undefined,
        '2038-01-05',
      );
      expect(rates.upcomingPayCurrency).toEqual({
        currency: 'AUD',
        effectiveMonth: '2038-03',
      });
    }));
});

async function seed(tx: Prisma.TransactionClient) {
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
    classroom: randomUUID(),
    schedule: randomUUID(),
  };
  // The booking quote estimated 300 LKR per USD.
  const quote = {
    pricing: [
      {
        startAt: FIRST.toISOString(),
        billingDate: '2038-01-05',
        snapshot: {
          lessonDate: '2038-01-05',
          baseMinutes: 60,
          lessonMinutes: 60,
          tutorRateMinor: 200_000,
          margin: { kind: 'family_price', hourlyMinor: 1500 },
          payFx: { payCurrency: 'LKR', billingCurrency: 'USD', rate: '300' },
          tutorPayLocalMinor: 200_000,
          tutorPayMinor: 667,
          marginMinor: 833,
          discountMinor: 0,
          familySubtotalMinor: 1500,
        },
      },
    ],
  };
  const policy = { billingTimezone: 'UTC', baseMinutes: 60, noShowBillable: true };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Pay currency spec', ${'pay-currency-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject)
    values (${ids.org}::uuid, ${ids.tutor}::uuid, 'Algebra')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2037-12-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2037-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  // Families are billed in USD with a $5 margin; this tutor is paid LKR 2,000 an hour and
  // families pay $15 an hour for them.
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2037-12-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2037-12-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings
      (org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, approved_at)
    values (${ids.org}::uuid, ${ids.subject}::uuid, ${ids.tutor}::uuid, 'tutor_rate', 'LKR', '2037-12-01', 200000, now())`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, tutor_profile_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.tutor}::uuid, 'tutor_family_price', 'USD', '2037-12-01', 1500)`;
  await tx.$executeRaw`insert into public.tutor_pay_currencies (org_id, tutor_profile_id, currency, effective_month, reason, created_by_account_id)
    values (${ids.org}::uuid, ${ids.tutor}::uuid, 'LKR', '2038-01-01', 'Paid in Sri Lanka', ${ids.staff}::uuid)`;
  // Today's cached feed: 320 LKR per USD.
  await tx.$executeRaw`insert into public.fx_rates (base_currency, rates, source, rates_as_of)
    values ('USD', '{"LKR": 320}'::jsonb, 'spec', now())
    on conflict (base_currency) do update set rates = excluded.rates, rates_as_of = excluded.rates_as_of`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${FIRST}, ${minutesAfter(FIRST, 60)}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold-pay-currency', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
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
