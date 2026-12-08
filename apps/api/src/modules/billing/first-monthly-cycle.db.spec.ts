/**
 * End-to-end at the API level (plan §2.4, TEST-032 "first monthly cycle"):
 * an existing classroom goes through its first monthly billing cycle on each
 * payment option, against a real Postgres with the Supabase migrations
 * applied. Dry run, activation with an opening balance, lessons completed and
 * swept, the monthly document run, reminders and notices, payment through
 * the family quote and checkout settlement (Stripe mocked, webhook replayed),
 * join coverage, a refund of unused credit and the ledger invariants. Opt in
 * with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest first-monthly-cycle.db
 *
 * Each test runs in one rolled-back transaction. Stripe and the schedule are fakes.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import {
  FamilyPaymentObservers,
  RefundUpdateObservers,
} from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { recordFamilyPaymentResult } from '@iconicedu/api/modules/payments/verified-family-payment';
import {
  billingNotices,
  confirmLesson,
  fixedOccurrences,
  ledgerInvariants,
  minutesAfter,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { BillingDocumentsService } from './billing-documents.service';
import { readBalances } from './credit-ledger.repository';
import { CreditRefundsService } from './credit-refunds.service';
import { FamilyBillingService } from './family-billing.service';
import { JoinCoverageService } from './join-coverage.service';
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

/** Activation needs a start date in the future: the cycle runs next January. */
const YEAR = new Date().getUTCFullYear() + 1;
const PREV = YEAR - 1;
const at = (iso: string) => new Date(iso);
/** Tuesdays at 17:00 UTC in January and the first two of February. */
const LESSONS = [
  `${YEAR}-01-05`,
  `${YEAR}-01-12`,
  `${YEAR}-01-19`,
  `${YEAR}-01-26`,
  `${YEAR}-02-02`,
  `${YEAR}-02-09`,
].map((date) => at(`${date}T17:00:00.000Z`));
const [JAN5, JAN12, , , FEB2] = LESSONS as [Date, Date, Date, Date, Date, Date];

interface Services {
  activation: ClassroomActivationService;
  documents: BillingDocumentsService;
  billing: FamilyBillingService;
  charges: LessonChargesService;
  coverage: JoinCoverageService;
  refunds: CreditRefundsService;
}

describeDb('first monthly cycle of an existing classroom (database)', () => {
  let prisma: PrismaClient;
  const gateway = {
    createFamilyCheckoutSession: jest.fn(),
    openCheckoutSessionUrl: jest.fn(),
    chargeSavedMethod: jest.fn(),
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
    options: { timezone?: string; lessons?: Date[] },
    run: (services: Services, tx: Tx, ids: ExistingClassroom) => Promise<void>,
  ) {
    const lessons = options.lessons ?? LESSONS;
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedExistingClassroom(tx, {
            firstLessonAt: lessons[0]!,
            timezone: options.timezone,
          });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(ids.staff);
          const occurrences = fixedOccurrences(lessons);
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(occurrences);
          const documents = new BillingDocumentsService(scoped);
          documents.useOccurrenceLister(occurrences);
          const billing = new FamilyBillingService(
            scoped,
            {
              requireStripeCheckoutAccount: jest.fn().mockResolvedValue('acct_org'),
            } as unknown as PaymentProvidersService,
            { gateway } as unknown as StripePaymentProvider,
            new FamilyPaymentObservers(),
          );
          const charges = new LessonChargesService(scoped);
          charges.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: minutesAfter(start, 60),
          }));
          const coverage = new JoinCoverageService(scoped);
          coverage.listOccurrences = occurrences;
          const refunds = new CreditRefundsService(
            scoped,
            { gateway } as unknown as StripePaymentProvider,
            new RefundUpdateObservers(),
          );
          await run(
            { activation, documents, billing, charges, coverage, refunds },
            tx,
            ids,
          );
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  /** Dry run, then activation; returns the enrollment id. */
  async function activate(
    { activation }: Services,
    ids: ExistingClassroom,
    input: Partial<Parameters<ClassroomActivationService['activate']>[3]>,
  ) {
    const dryRun = await activation.dryRun('auth', ids.org);
    expect(dryRun.classrooms).toEqual([
      expect.objectContaining({
        learningSpaceId: ids.classroom,
        billingFamilyIds: [ids.family],
        currency: 'USD',
        lessonPrice: { familyPriceMinor: 4500, tutorPayMinor: 4000 },
        issues: [],
        ready: true,
      }),
    ]);
    const result = await activation.activate('auth', ids.org, ids.classroom, {
      billingFamilyId: ids.family,
      billingStartDate: `${YEAR}-01-01`,
      legacyCollectionClosed: true,
      reason: 'Moving the family off the legacy payment link',
      ...input,
    });
    await expect(activation.dryRun('auth', ids.org)).resolves.toMatchObject({
      classrooms: [],
    });
    return result.enrollmentId;
  }

  async function account(tx: Tx, ids: ExistingClassroom) {
    return tx.familyBillingAccount.findFirstOrThrow({
      where: { orgId: ids.org, familyId: ids.family },
    });
  }

  async function expectLedgerSound(tx: Tx, billingAccountId: string) {
    expect(await ledgerInvariants(tx, billingAccountId)).toEqual({
      unbalanced: [],
      negative: [],
      overAllocated: [],
    });
  }

  async function payByCheckout(
    { billing }: Services,
    tx: Tx,
    ids: ExistingClassroom,
    sessionId: string,
    paymentIntentId: string,
  ) {
    gateway.createFamilyCheckoutSession.mockResolvedValue({
      id: sessionId,
      url: `https://checkout.stripe.test/${sessionId}`,
    });
    const quote = await billing.quote(ids.guardianAuth, ids.org, ids.family, {
      currency: 'USD',
      selection: { payAll: true },
    });
    await expect(
      billing.startPayment(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
        quoteVersion: quote.quoteVersion,
        returnPath: '/org/billing',
      }),
    ).resolves.toEqual({ url: `https://checkout.stripe.test/${sessionId}` });
    const payment = await tx.familyPayment.findFirstOrThrow({
      where: { orgId: ids.org, stripeSessionId: sessionId },
    });
    const paid = {
      outcome: 'paid' as const,
      paymentId: payment.id,
      paymentIntentId,
      amountMinor: quote.totalMinor,
      currency: 'USD',
      customerId: 'cus_family',
    };
    await recordFamilyPaymentResult(tx, 'acct_org', paid);
    await billing.settle(payment.id);
    // Stripe replays the webhook: recorded again as the same result, settled once.
    await recordFamilyPaymentResult(tx, 'acct_org', paid);
    await expect(billing.settle(payment.id)).resolves.toBeNull();
    return { payment, quote };
  }

  it('lesson credit: opening credit, January top-up at the notice boundary, reminders, join coverage, checkout, refund', () =>
    inRollback({}, async (services, tx, ids) => {
      const { documents, billing, charges, coverage, refunds } = services;
      const enrollmentId = await activate(services, ids, {
        paymentOption: 'lesson_credit',
        openingCreditMinor: 6000,
        openingCreditReference: 'legacy-balance-2026',
      });
      const billingAccount = await account(tx, ids);
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 6000,
      });

      // The top-up goes out exactly the 5-day notice window before January 1.
      await expect(
        documents.runOrg(ids.org, at(`${PREV}-12-26T23:59:59Z`)),
      ).resolves.toBe(0);
      await expect(
        documents.runOrg(ids.org, at(`${PREV}-12-27T00:00:00Z`)),
      ).resolves.toBe(1);
      await expect(
        documents.runOrg(ids.org, at(`${PREV}-12-27T06:00:00Z`)),
      ).resolves.toBe(0);
      const topUp = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      // Opening credit covers the first lesson; the $15 left is netted from the rest.
      expect(topUp).toMatchObject({
        kind: 'credit_top_up',
        status: 'issued',
        subtotalMinor: 13500n,
        creditAppliedMinor: 1500n,
        totalDueMinor: 12000n,
      });
      expect(topUp.dueDate!.toISOString().slice(0, 10)).toBe(`${YEAR}-01-01`);
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 1500,
        paid_reserved: 4500,
      });

      // Reminders: due soon three days before at 09:00, due today, past due the day after.
      const remind = (iso: string) => billing.sendPaymentReminders(at(iso));
      await expect(remind(`${PREV}-12-29T08:59:59Z`)).resolves.toBe(0);
      await expect(remind(`${PREV}-12-29T09:00:00Z`)).resolves.toBe(1);
      await expect(remind(`${PREV}-12-29T15:00:00Z`)).resolves.toBe(0);
      await expect(remind(`${YEAR}-01-01T09:00:00Z`)).resolves.toBe(1);
      await expect(remind(`${YEAR}-01-02T09:00:00Z`)).resolves.toBe(1);
      // Notice wording and grouping are being reworked; the reminders themselves are stable.
      expect((await billingNotices(tx, ids.org)).map((row) => row.verb)).toEqual(
        expect.arrayContaining([
          'billing.payment.due_soon',
          'billing.payment.due_today',
          'billing.payment.past_due',
        ]),
      );

      // Join coverage: the first lesson is covered by the opening credit.
      await expect(
        coverage.forLearner(ids.org, ids.channel, ids.learner, minutesAfter(JAN5, -10)),
      ).resolves.toMatchObject({ status: 'covered' });
      await confirmLesson(tx, ids, JAN5);
      await expect(charges.sweep(minutesAfter(JAN5, 120))).resolves.toMatchObject({
        changed: 1,
        failed: 0,
      });
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_reserved: 0,
        recognized: 4500,
      });

      // The second lesson is unpaid; with no allowance the learner must pay first.
      await coverage.overrideAllowance('auth', ids.org, {
        enrollmentId,
        allowanceWeeks: 0,
        reason: 'Pay before each lesson',
      });
      const beforeSecond = minutesAfter(JAN12, -10);
      await expect(
        coverage.forLearner(ids.org, ids.channel, ids.learner, beforeSecond),
      ).resolves.toMatchObject({ status: 'payment_needed', amountMinor: 4500 });
      await expect(
        coverage.assertLearnerMayJoin({
          orgId: ids.org,
          channelId: ids.channel,
          profileId: ids.learner,
          profileKind: 'child',
          now: beforeSecond,
        }),
      ).rejects.toMatchObject({ status: 402 });

      // The guardian pays the top-up by checkout; the replayed webhook changes nothing.
      const { payment, quote } = await payByCheckout(
        services,
        tx,
        ids,
        'cs_topup',
        'pi_topup',
      );
      expect(quote).toMatchObject({ totalMinor: 12000 });
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: topUp.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      await expect(
        tx.familyPayment.findUniqueOrThrow({ where: { id: payment.id } }),
      ).resolves.toMatchObject({ status: 'paid', unappliedMinor: 0n });
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 13500,
        recognized: 4500,
      });
      // Access is restored.
      await expect(
        coverage.forLearner(ids.org, ids.channel, ids.learner, beforeSecond),
      ).resolves.toMatchObject({ status: 'covered' });
      const verbs = (await billingNotices(tx, ids.org)).map((row) => row.verb);
      expect(verbs.filter((verb) => verb === 'billing.payment.received')).toHaveLength(1);
      // A paid top-up gets no more reminders.
      await expect(remind(`${YEAR}-01-08T09:00:00Z`)).resolves.toBe(0);

      // The family sends $20 more by bank transfer; staff refund it as unused credit.
      const nothingDue = await billing.quoteForStaff('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
      });
      expect(nothingDue.totalMinor).toBe(0);
      await billing.recordExternalPayment('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
        quoteVersion: nothingDue.quoteVersion,
        amountMinor: 2000,
        externalReference: 'BANK-EXTRA',
      });
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 2000,
      });
      const refund = await refunds.refundByStaff('auth', ids.org, {
        familyId: ids.family,
        currency: 'USD',
        amountMinor: 2000,
        reason: 'Overpayment returned',
      });
      expect(refund).toMatchObject({ status: 'approved', amountMinor: 2000 });
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 13500,
        recognized: 4500,
      });
      // Reserved credit is never refunded beyond what is unused.
      await expect(
        refunds.refundByStaff('auth', ids.org, {
          familyId: ids.family,
          currency: 'USD',
          amountMinor: 1,
          reason: 'Too much',
        }),
      ).rejects.toMatchObject({ status: expect.any(Number) });
      await expectLedgerSound(tx, billingAccount.id);
    }));

  it('pay after lessons: the January bill at the completion cutoff, overdue notices, checkout, and a late adjustment on the next bill', () =>
    inRollback({}, async (services, tx, ids) => {
      const { documents, billing, charges, coverage } = services;
      await tx.$executeRaw`update public.org_billing_settings set month_end_review = 'auto_send'
        where org_id = ${ids.org}::uuid`;
      const enrollmentId = await activate(services, ids, {
        paymentOption: 'pay_after',
        payingGuardianAccountId: ids.guardian,
        termsVersion: 'terms-v1',
      });

      // Pay-after lessons are never checked at join.
      await expect(
        coverage.forLearner(ids.org, ids.channel, ids.learner, minutesAfter(JAN5, -10)),
      ).resolves.toMatchObject({ status: 'not_applicable' });
      for (const lesson of LESSONS.slice(0, 4)) {
        await confirmLesson(tx, ids, lesson);
        await charges.sweep(minutesAfter(lesson, 120));
      }
      const charged = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      expect(charged.map((row) => [row.paymentOption, row.outcome])).toEqual(
        Array(4).fill(['pay_after', 'billable']),
      );
      // No top-up is ever issued for pay-after.
      await documents.runOrg(ids.org, at(`${PREV}-12-28T12:00:00Z`));
      await expect(tx.billingDocument.count({ where: { orgId: ids.org } })).resolves.toBe(
        0,
      );

      // January is billed exactly once the 3-day completion cutoff passes.
      await expect(
        documents.runOrg(ids.org, at(`${YEAR}-02-03T23:59:59Z`)),
      ).resolves.toBe(0);
      await expect(
        documents.runOrg(ids.org, at(`${YEAR}-02-04T00:00:00Z`)),
      ).resolves.toBe(1);
      const bill = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(bill).toMatchObject({
        kind: 'lessons_bill',
        status: 'issued',
        subtotalMinor: 18000n,
        totalDueMinor: 18000n,
      });
      expect(bill.dueDate!.toISOString().slice(0, 10)).toBe(`${YEAR}-02-14`);

      // Overdue: the day after the due date, then the last day of the grace period.
      const remind = (iso: string) => billing.sendPaymentReminders(at(iso));
      await expect(remind(`${YEAR}-02-15T08:59:00Z`)).resolves.toBe(0);
      await expect(remind(`${YEAR}-02-15T09:00:00Z`)).resolves.toBe(1);
      await expect(remind(`${YEAR}-02-16T09:00:00Z`)).resolves.toBe(0);
      await expect(remind(`${YEAR}-02-21T09:00:00Z`)).resolves.toBe(1);
      const verbs = (await billingNotices(tx, ids.org)).map((row) => row.verb);
      expect(verbs.filter((verb) => verb === 'billing.payment.past_due')).toHaveLength(2);

      const { quote } = await payByCheckout(services, tx, ids, 'cs_bill', 'pi_bill');
      expect(quote.totalMinor).toBe(18000);
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: bill.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      const billingAccount = await account(tx, ids);
      expect(await readBalances(tx, billingAccount.id)).toMatchObject({
        paid_available: 0,
        bill_settlement: 18000,
      });

      // Late change: the family disputes the January 12 lesson and staff decide
      // the tutor was absent. February's bill credits it as an adjustment.
      const disputedAt = at(`${YEAR}-02-05T10:00:00Z`);
      await tx.$executeRaw`
        update public.class_session_completions
           set status = 'disputed', dispute_category = 'teacher_absent',
               disputed_at = ${disputedAt}, updated_at = ${disputedAt}
         where org_id = ${ids.org}::uuid and profile_id = ${ids.learner}::uuid
           and occurrence_key = ${JAN12}
      `;
      await charges.sweep(minutesAfter(disputedAt, 5));
      await tx.lessonBillingResolution.create({
        data: {
          orgId: ids.org,
          enrollmentId,
          occurrenceKey: JAN12,
          decision: 'teacher_absent',
          actorAccountId: ids.staff,
          reason: 'Tutor did not join',
          createdAt: minutesAfter(disputedAt, 10),
        },
      });
      await charges.sweep(minutesAfter(disputedAt, 15));
      for (const lesson of LESSONS.slice(4)) {
        await confirmLesson(tx, ids, lesson);
        await charges.sweep(minutesAfter(lesson, 120));
      }
      await expect(
        documents.runOrg(ids.org, at(`${YEAR}-03-04T00:00:00Z`)),
      ).resolves.toBe(1);
      const february = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org, id: { not: bill.id } },
      });
      const lines = (
        await tx.billingDocumentLine.findMany({ where: { documentId: february.id } })
      )
        .map((line) => [line.lineKind, Number(line.amountMinor)])
        .sort();
      expect(lines).toEqual([
        ['adjustment', -4500],
        ['lesson', 4500],
        ['lesson', 4500],
      ]);
      expect(february).toMatchObject({ subtotalMinor: 4500n, kind: 'lessons_bill' });
      // The first bill is not collected again.
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: bill.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      expect(FEB2.getUTCMonth()).toBe(1);
      await expectLedgerSound(tx, billingAccount.id);
    }));

  it('sends reminders at 09:00 local through a daylight-saving change (America/New_York)', () => {
    // Due soon falls on the second Sunday of March, when clocks go forward.
    const dstSunday = secondSundayOfMarch(YEAR);
    const runDay = addDays(dstSunday, -7);
    const februaryLessons = [2, 9, 16, 23].map((day) =>
      // 17:00 EST
      at(`${YEAR}-02-${String(day).padStart(2, '0')}T22:00:00.000Z`),
    );
    return inRollback(
      { timezone: 'America/New_York', lessons: februaryLessons },
      async (services, tx, ids) => {
        const { documents, billing, charges } = services;
        await tx.$executeRaw`update public.org_billing_settings
          set month_end_review = 'auto_send', completion_cutoff_days = 0
          where org_id = ${ids.org}::uuid`;
        await activate(services, ids, {
          paymentOption: 'pay_after',
          payingGuardianAccountId: ids.guardian,
          termsVersion: 'terms-v1',
        });
        for (const lesson of februaryLessons) {
          await confirmLesson(tx, ids, lesson);
          await charges.sweep(minutesAfter(lesson, 120));
        }
        // Local midnight of the run day is 05:00 UTC (EST): the bill is dated that day.
        await expect(documents.runOrg(ids.org, at(`${runDay}T05:00:00Z`))).resolves.toBe(
          1,
        );
        const bill = await tx.billingDocument.findFirstOrThrow({
          where: { orgId: ids.org },
        });
        const due = addDays(runDay, 10);
        expect(bill.dueDate!.toISOString().slice(0, 10)).toBe(due);
        expect(addDays(due, -3)).toBe(dstSunday);
        // 09:00 EDT on the DST Sunday is 13:00 UTC, an hour earlier than in winter.
        const remind = (iso: string) => billing.sendPaymentReminders(at(iso));
        await expect(remind(`${dstSunday}T12:59:59Z`)).resolves.toBe(0);
        await expect(remind(`${dstSunday}T13:00:00Z`)).resolves.toBe(1);
        await expect(remind(`${due}T12:59:59Z`)).resolves.toBe(0);
        await expect(remind(`${due}T13:00:00Z`)).resolves.toBe(1);
        // Lesson dates are local: 17:00 EST on a Tuesday stays that Tuesday.
        const dates = (
          await tx.lessonCharge.findMany({
            where: { orgId: ids.org },
            orderBy: { occurrenceKey: 'asc' },
          })
        ).map((row) => row.billingDate.toISOString().slice(0, 10));
        expect(dates).toEqual(
          februaryLessons.map((lesson) => lesson.toISOString().slice(0, 10)),
        );
      },
    );
  });
});

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function secondSundayOfMarch(year: number) {
  const firstWeekday = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const firstSunday = 1 + ((7 - firstWeekday) % 7);
  return `${year}-03-${String(firstSunday + 7).padStart(2, '0')}`;
}
