/**
 * Monthly top-ups and bills, family payments and autopay against a real
 * Postgres with the Supabase migrations applied (TASK-009, TASK-011,
 * TASK-013). Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest family-billing.db
 *
 * Each test runs in one transaction that is rolled back after the deferred
 * ledger invariants are forced to run. Stripe and the schedule are fakes.
 */
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { AUTOPAY_CONSENT_TEXT, autoReloadConsentText } from '@iconicedu/shared-types';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { FamilyPaymentObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { recordFamilyPaymentResult } from '@iconicedu/api/modules/payments/verified-family-payment';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { BillingDocumentsService } from './billing-documents.service';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
} from './credit-ledger.repository';
import { FamilyBillingService } from './family-billing.service';
import { JoinCoverageService } from './join-coverage.service';
import { scopedClient } from '../../../test/existing-classroom.db-fixture';
import { BillingPricingService } from './billing-pricing.service';
import { PaymentOptionSwitchService } from './payment-option-switch.service';
import { readUpcomingCreditLessons } from './upcoming-lessons.reader';
import { sendCardExpiryReminders } from './family-billing-notices';
import { readFamilyStatement } from './family-statement';
import { readFamilyPastDue } from './past-due';
import { recordSavedPaymentMethod } from '@iconicedu/api/modules/payments/verified-family-payment';
import { PastDueService } from './past-due.service';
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

const JANUARY = [5, 12, 19, 26].map(
  (day) => new Date(`2027-01-${String(day).padStart(2, '0')}T17:00:00.000Z`),
);
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

describeDb('family billing (database)', () => {
  let prisma: PrismaClient;
  const gateway = {
    createFamilyCheckoutSession: jest.fn(),
    createSetupSession: jest.fn(),
    ensureCustomer: jest.fn().mockResolvedValue('cus_family'),
    openCheckoutSession: jest.fn(),
    expireCheckoutSession: jest.fn(),
    chargeSavedMethod: jest.fn(),
    detachPaymentMethod: jest.fn().mockResolvedValue(undefined),
  };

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
    paymentOption: 'lesson_credit' | 'pay_after',
    run: (
      services: {
        documents: BillingDocumentsService;
        billing: FamilyBillingService;
        switches: PaymentOptionSwitchService;
        coverage: JoinCoverageService;
      },
      tx: Prisma.TransactionClient,
      ids: Fixture,
    ) => Promise<void>,
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seed(tx, paymentOption);
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          }) as unknown as PrismaService;
          requireBillingStaff.mockResolvedValue(ids.staff);
          const documents = new BillingDocumentsService(scoped);
          documents.useOccurrenceLister(async (_org, scheduleIds, from, to) =>
            JANUARY.filter((start) => start >= from && start < to).map((start) => ({
              scheduleId: scheduleIds[0]!,
              occurrenceKey: start,
              startAt: start,
              endAt: minutesAfter(start, 60),
            })),
          );
          const billing = new FamilyBillingService(
            scoped,
            {
              requireStripeCheckoutAccount: jest.fn().mockResolvedValue('acct_org'),
              checkoutClient: jest.fn().mockResolvedValue(null),
            } as unknown as PaymentProvidersService,
            { gateway } as unknown as StripePaymentProvider,
            new FamilyPaymentObservers(),
          );
          const switches = new PaymentOptionSwitchService(scoped);
          const coverage = new JoinCoverageService(scoped);
          coverage.listOccurrences = async (_org, scheduleIds, from, to) =>
            JANUARY.filter((start) => start >= from && start < to).map((start) => ({
              scheduleId: scheduleIds[0]!,
              occurrenceKey: start,
              startAt: start,
              endAt: minutesAfter(start, 60),
            }));
          await run({ documents, billing, switches, coverage }, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  it("shows a later payment option change on the classroom's billing", () =>
    inRollback('lesson_credit', async ({ switches }, tx, ids) => {
      const pricing = new BillingPricingService(scopedClient(tx));
      jest.spyOn(pricing, 'seesClassFamilyPrices').mockResolvedValue(true);
      const enrollment = async () =>
        (
          await pricing.getClassroomBilling(
            'auth',
            ids.org,
            ids.classroom,
            new Date().toISOString().slice(0, 10),
          )
        ).students[0]!.enrollment;
      expect(await enrollment()).toMatchObject({
        paymentOption: 'lesson_credit',
        upcomingPaymentOption: null,
      });
      await switches.switchOption('auth', ids.org, ids.enrollment, {
        toOption: 'pay_after',
        effectiveFrom: '2099-01-01',
        reason: 'Family asked to be billed after lessons',
        operationKey: 'switch-later',
        payingGuardianAccountId: ids.guardian,
        acceptedTermsVersion: 'terms-v1',
      });
      expect(await enrollment()).toMatchObject({
        paymentOption: 'lesson_credit',
        upcomingPaymentOption: { option: 'pay_after', effectiveFrom: '2099-01-01' },
      });
    }));

  it('issues a top-up for next month less credit on hand, once, and reserves its lessons when paid', () =>
    inRollback('lesson_credit', async ({ documents, billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'purchase',
        operation: { type: 'purchase', amountMinor: 5000 },
        actor: { kind: 'stripe', id: null },
      });

      // Inside the 5-day notice window before January.
      const now = new Date('2026-12-28T12:00:00Z');
      await expect(documents.runOrg(ids.org, now)).resolves.toBe(1);
      await expect(documents.runOrg(ids.org, now)).resolves.toBe(0);
      const [topUp] = await tx.billingDocument.findMany({ where: { orgId: ids.org } });
      // Credit covers the first lesson now; the other three, less the $5 left, are asked for.
      expect(topUp).toMatchObject({
        kind: 'credit_top_up',
        status: 'issued',
        number: 1n,
        subtotalMinor: 13500n,
        creditAppliedMinor: 500n,
        totalDueMinor: 13000n,
      });
      expect(topUp!.dueDate?.toISOString().slice(0, 10)).toBe('2027-01-01');
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 500,
        paid_reserved: 4500,
      });

      // TASK-023: one coming-up notice for next month's top-up, to the guardian
      // who pays, instead of a notice per document; a rerun does not repeat it.
      const notices = () =>
        tx.$queryRaw<Array<{ dedupeKey: string; payload: Record<string, unknown> }>>`
          select dedupe_key as "dedupeKey", payload from public.event_outbox
           where org_id = ${ids.org}::uuid and event_kind = 'billing_notice'
           order by created_at, dedupe_key
        `;
      await documents.runOrg(ids.org, new Date('2026-12-28T16:00:00Z'));
      expect(await notices()).toEqual([
        {
          dedupeKey: `billing_notice:coming_up:${account.id}:2027-01`,
          payload: expect.objectContaining({
            verb: 'billing.coming_up',
            familyId: ids.family,
            recipientProfileIds: [ids.guardianProfile],
            amountMinor: 13000,
            documentIds: [topUp!.id],
            dueDate: '2027-01-01',
          }),
        },
      ]);
      // Due soon goes three days before the due date, after 09:00 local, once.
      await expect(
        billing.sendPaymentReminders(new Date('2026-12-29T08:30:00Z')),
      ).resolves.toBe(0);
      await expect(
        billing.sendPaymentReminders(new Date('2026-12-29T10:00:00Z')),
      ).resolves.toBe(1);
      await expect(
        billing.sendPaymentReminders(new Date('2026-12-29T15:00:00Z')),
      ).resolves.toBe(0);
      // TASK-017: the combined reminder, keyed per family account, event and day.
      expect((await notices()).map((row) => row.dedupeKey).sort()).toEqual([
        `billing_notice:coming_up:${account.id}:2027-01`,
        `billing_notice:family:${account.id}:due_soon:2026-12-29`,
      ]);

      const quote = await billing.quoteForStaff('auth', ids.org, ids.family, {
        currency: 'usd',
        selection: { payAll: true },
      });
      expect(quote.items).toEqual([
        expect.objectContaining({ id: topUp!.id, outstandingMinor: 13000 }),
      ]);
      // A stale quote is refused.
      await expect(
        billing.recordExternalPayment('auth', ids.org, ids.family, {
          currency: 'USD',
          selection: { payAll: true },
          quoteVersion: 'b'.repeat(64),
          amountMinor: 13000,
          externalReference: 'BANK-1',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'stale_quote' }),
      });
      const summary = await billing.recordExternalPayment('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
        quoteVersion: quote.quoteVersion,
        amountMinor: 13000,
        externalReference: 'BANK-1',
      });
      expect(summary.accounts[0]).toMatchObject({ totalDueMinor: 0, openItems: [] });
      await expect(
        billing.recordExternalPayment('auth', ids.org, ids.family, {
          currency: 'USD',
          selection: { payAll: true },
          quoteVersion: quote.quoteVersion,
          amountMinor: 13000,
          externalReference: 'BANK-1',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'payment_reference_used' }),
      });
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: topUp!.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      // The top-up stays credit (refundable) and is reserved for its lessons.
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 18000,
        bill_settlement: 0,
      });
      // The receipt commits with the settlement; a paid bill gets no more reminders.
      expect((await notices()).map((row) => row.payload.verb)).toContain(
        'billing.payment.received',
      );
      await expect(
        billing.sendPaymentReminders(new Date('2027-01-01T10:00:00Z')),
      ).resolves.toBe(0);
    }));

  it('lists a past-due classroom, records staff decisions, and reads the family statement (TASK-017, TASK-023)', () =>
    inRollback('pay_after', async ({ billing, switches }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const bill = await tx.billingDocument.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          kind: 'lessons_bill',
          periodMonth: new Date('2026-10-01T00:00:00Z'),
          subtotalMinor: 9000n,
          totalDueMinor: 9000n,
          generationKey: 'past-due-bill',
        },
      });
      await tx.billingDocumentLine.create({
        data: {
          orgId: ids.org,
          documentId: bill.id,
          lineKind: 'lessons_credit',
          enrollmentId: ids.enrollment,
          learnerProfileId: ids.learner,
          classroomId: ids.classroom,
          description: 'October lessons',
          lessonCount: 2,
          amountMinor: 9000n,
        },
      });
      await tx.billingDocument.update({
        where: { id: bill.id },
        data: {
          status: 'issued',
          number: 5n,
          issuedAt: new Date('2026-11-03T00:00:00Z'),
          dueDate: new Date('2026-11-13T00:00:00Z'),
        },
      });
      await expect(readFamilyPastDue(tx, ids.org, ids.family)).resolves.toEqual([
        { currency: 'USD', pastDueMinor: 9000, oldestDueDate: '2026-11-13' },
      ]);

      const scoped = new Proxy(tx, {
        get: (target, key) =>
          key === '$transaction'
            ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
            : Reflect.get(target, key),
      }) as unknown as PrismaService;
      const pastDue = new PastDueService(scoped, switches);
      pastDue.now = () => new Date('2026-12-07T12:00:00Z');
      const overview = await pastDue.overview('auth', ids.org);
      expect(overview.classrooms).toEqual([
        expect.objectContaining({
          enrollmentId: ids.enrollment,
          pastDueMinor: 9000,
          pastGrace: true,
          lastDecision: null,
        }),
      ]);
      await pastDue.decide('auth', ids.org, ids.enrollment, {
        decision: 'pause',
        reason: 'October bill unpaid after grace',
      });
      await expect(
        tx.tutoringEnrollment.findUniqueOrThrow({ where: { id: ids.enrollment } }),
      ).resolves.toMatchObject({ status: 'paused' });
      await pastDue.decide('auth', ids.org, ids.enrollment, {
        decision: 'release',
        reason: 'Family called; paying Friday',
      });
      const after = await pastDue.overview('auth', ids.org);
      expect(after.classrooms[0]).toMatchObject({
        status: 'active',
        lastDecision: { decision: 'release', reason: 'Family called; paying Friday' },
      });
      expect(
        await billingAudit(tx).count({
          where: {
            orgId: ids.org,
            action: 'past_due_decision',
            targetId: ids.enrollment,
          },
        }),
      ).toBe(2);

      // TASK-022: the classroom's share of what is open, from Billing.
      const summary = await (
        billing as unknown as {
          summaryOf: (
            org: string,
            family: string,
          ) => ReturnType<FamilyBillingService['summary']>;
        }
      ).summaryOf(ids.org, ids.family);
      expect(summary.classrooms[0]).toMatchObject({
        openMinor: 9000,
        openDocumentIds: [bill.id],
        reservedCreditMinor: 0,
      });

      // TASK-023: the statement for October covers the classroom and Pay all due.
      const statement = await readFamilyStatement(
        tx,
        { ...account, orgId: ids.org, familyId: ids.family },
        '2026-10-01',
      );
      expect(statement).toMatchObject({
        month: '2026-10',
        totalDueMinor: 9000,
        nextDueDate: '2026-11-13',
      });
      expect(statement.learners[0]!.classrooms[0]).toMatchObject({
        enrollmentId: ids.enrollment,
        paymentOption: 'pay_after',
        billedMinor: 9000,
        billedLessonCount: 2,
      });

      // REQ-015: the autopay card expiring next month is flagged once.
      await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_org',
          stripeCustomerId: 'cus_1',
          stripePaymentMethodId: 'pm_1',
          status: 'active',
          cardLast4: '4242',
          cardExpMonth: 1,
          cardExpYear: 2027,
          autopayConsentedByAccountId: ids.guardian,
          autopayConsentedAt: new Date('2026-11-01T00:00:00Z'),
          autopayConsentText: 'I agree',
        },
      });
      const logger = { error: jest.fn() };
      const now = new Date('2026-12-07T12:00:00Z');
      await expect(sendCardExpiryReminders(scoped, logger, now)).resolves.toBe(1);
      await expect(sendCardExpiryReminders(scoped, logger, now)).resolves.toBe(0);
      const [card] = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'billing_notice:card_expiring:%'`;
      expect(card!.payload).toMatchObject({
        verb: 'billing.card.expiring',
        cardLast4: '4242',
        cardExpiry: '01/2027',
      });
      expect(logger.error).not.toHaveBeenCalled();
    }));

  it('switches a classroom to pay-after from a date, releasing only later lessons’ credit, once (TASK-010)', () =>
    inRollback('lesson_credit', async ({ documents, billing, switches }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      // Top up and pay for January, so all four lessons hold credit.
      await documents.runOrg(ids.org, new Date('2026-12-28T12:00:00Z'));
      const [topUp] = await tx.billingDocument.findMany({ where: { orgId: ids.org } });
      const quote = await billing.quoteForStaff('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
      });
      await billing.recordExternalPayment('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { payAll: true },
        quoteVersion: quote.quoteVersion,
        amountMinor: Number(topUp!.totalDueMinor),
        externalReference: 'BANK-1',
      });
      expect(await readBalances(tx, account.id)).toMatchObject({ paid_reserved: 18000 });

      switches.now = () => new Date('2027-01-08T12:00:00Z');
      const preview = await switches.preview('auth', ids.org, ids.enrollment, {
        toOption: 'pay_after',
        effectiveFrom: '2027-01-13',
      });
      expect(preview).toMatchObject({
        fromOption: 'lesson_credit',
        toOption: 'pay_after',
        releasedCreditMinor: 9000,
        releasedLessonCount: 2,
        needsPayAfterConsent: true,
        refusal: null,
      });
      // The default is the next 1st.
      await expect(
        switches.preview('auth', ids.org, ids.enrollment, { toOption: 'pay_after' }),
      ).resolves.toMatchObject({ effectiveFrom: '2027-02-01', releasedLessonCount: 0 });

      const input = {
        toOption: 'pay_after' as const,
        effectiveFrom: '2027-01-13',
        reason: 'Family asked to be billed after lessons',
        operationKey: 'switch-op-1',
        payingGuardianAccountId: ids.guardian,
        acceptedTermsVersion: 'terms-v1',
      };
      await expect(
        switches.switchOption('auth', ids.org, ids.enrollment, {
          ...input,
          acceptedTermsVersion: undefined,
        }),
      ).rejects.toMatchObject({ status: 400 });
      const done = await switches.switchOption('auth', ids.org, ids.enrollment, input);
      expect(done.history).toEqual([
        expect.objectContaining({
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          effectiveFrom: '2027-01-13',
          releasedCreditMinor: 9000,
        }),
      ]);
      // A retry is the same switch; a second switch on that date is refused.
      await switches.switchOption('auth', ids.org, ids.enrollment, input);
      await expect(
        switches.switchOption('auth', ids.org, ids.enrollment, {
          ...input,
          operationKey: 'switch-op-2',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'later_switch_exists' }),
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 9000,
        paid_reserved: 9000,
      });
      // Only the lessons before the date are still lesson credit.
      const lessons = await readUpcomingCreditLessons(
        tx,
        {
          orgId: ids.org,
          billingAccountId: account.id,
          familyId: ids.family,
          currency: 'USD',
          from: new Date('2027-01-01T00:00:00Z'),
          to: new Date('2027-02-01T00:00:00Z'),
          now: new Date('2027-01-08T12:00:00Z'),
        },
        async (_org, scheduleIds, from, to) =>
          JANUARY.filter((start) => start >= from && start < to).map((start) => ({
            scheduleId: scheduleIds[0]!,
            occurrenceKey: start,
            startAt: start,
            endAt: minutesAfter(start, 60),
          })),
      );
      expect(lessons.map((lesson) => lesson.billingDate)).toEqual([
        '2027-01-05',
        '2027-01-12',
      ]);
      const [audit] = await billingAudit(tx).findMany({
        where: { orgId: ids.org, action: 'payment_option_switched' },
      });
      expect(audit).toMatchObject({ actorId: ids.staff, targetId: ids.enrollment });
      const notices = await tx.$queryRaw<Array<{ verb: string }>>`
        select payload ->> 'verb' as verb from public.event_outbox
         where org_id = ${ids.org}::uuid and event_kind = 'billing_notice'`;
      expect(notices.map((row) => row.verb)).toContain('billing.payment_option.changed');
    }));

  it('checks a learner’s lesson before they join: allowance, payment needed, staff override (TASK-032)', () =>
    inRollback('lesson_credit', async ({ coverage }, tx, ids) => {
      const channel = randomUUID();
      await tx.$executeRaw`insert into public.channels (id, org_id, kind, topic, visibility, purpose)
        values (${channel}::uuid, ${ids.org}::uuid, 'channel', 'Algebra', 'private', 'learning-space')`;
      await tx.$executeRaw`insert into public.learning_space_channels (org_id, learning_space_id, channel_id, is_primary)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, ${channel}::uuid, true)`;
      const join = (now: Date, profileKind = 'child') =>
        coverage.assertLearnerMayJoin({
          orgId: ids.org,
          channelId: channel,
          profileId: ids.learner,
          profileKind,
          now,
        });
      const beforeLesson = new Date('2027-01-05T16:30:00Z');

      // Nothing reserved, nothing owed: the default one-week allowance runs.
      await expect(
        coverage.forLearner(ids.org, channel, ids.learner, beforeLesson),
      ).resolves.toMatchObject({
        status: 'within_allowance',
        familyId: ids.family,
        amountMinor: 4500,
        allowanceEndsOn: '2027-01-11',
        lessonStartAt: '2027-01-05T17:00:00.000Z',
      });
      await expect(join(beforeLesson)).resolves.toBeUndefined();
      // Between lessons there is nothing to check.
      await expect(
        coverage.forLearner(
          ids.org,
          channel,
          ids.learner,
          new Date('2027-01-07T12:00:00Z'),
        ),
      ).resolves.toMatchObject({ status: 'not_applicable' });

      // With no allowance for this classroom the learner must pay first; the tutor is never checked.
      await coverage.overrideAllowance('auth', ids.org, {
        enrollmentId: ids.enrollment,
        allowanceWeeks: 0,
        reason: 'Family asked to pay before each lesson',
      });
      await expect(join(beforeLesson)).rejects.toMatchObject({
        status: 402,
        response: expect.objectContaining({
          code: 'payment_needed',
          coverage: expect.objectContaining({ amountMinor: 4500 }),
        }),
      });
      await expect(join(beforeLesson, 'educator')).resolves.toBeUndefined();

      // Staff let this one lesson through, with an audit entry.
      await coverage.overrideLesson('auth', ids.org, ids.enrollment, {
        occurrenceKey: '2027-01-05T17:00:00.000Z',
        reason: 'Payment promised by phone',
      });
      await expect(join(beforeLesson)).resolves.toBeUndefined();
      const actions = await billingAudit(tx).findMany({
        where: { orgId: ids.org },
        select: { action: true },
      });
      expect(actions.map((row) => row.action)).toEqual(
        expect.arrayContaining([
          'payment_allowance_overridden',
          'lesson_join_overridden',
        ]),
      );
      // The next lesson is not overridden.
      await expect(join(new Date('2027-01-12T16:30:00Z'))).rejects.toMatchObject({
        status: 402,
      });
    }));

  it('flags drafts for month-end review and sends only unflagged ones when the window ends (TASK-036)', () =>
    inRollback('pay_after', async ({ documents }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      for (const start of JANUARY.slice(0, 2)) await charge(tx, ids, account.id, start);
      const reviewer = randomUUID();
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.staff}::uuid`;
      await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
        values (${reviewer}::uuid, ${ids.org}::uuid, ${ids.staff}::uuid, 'staff')`;
      await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
        values (${ids.org}::uuid, ${ids.staff}::uuid, 'owner')`;
      const reviewers = () => tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'bills_to_review:%'`;
      // Before 09:00 the draft is made, but nobody is told yet.
      await documents.runOrg(ids.org, new Date('2027-02-04T06:00:00Z'));
      expect(await reviewers()).toEqual([]);
      await documents.runOrg(ids.org, new Date('2027-02-04T18:00:00Z'));
      const told = await reviewers();
      expect(told).toHaveLength(1);
      expect(told[0]!.payload).toMatchObject({
        verb: 'billing.bills_to_review',
        recipientProfileIds: [reviewer],
        billsToReview: 1,
        billsFlagged: 1,
      });
      // The same draft is not news the next day.
      await documents.runOrg(ids.org, new Date('2027-02-05T18:00:00Z'));
      expect(await reviewers()).toHaveLength(1);
      // The window counts from when the draft was made: pin it to the run's clock.
      await tx.$executeRaw`update public.billing_documents set created_at = '2027-02-04T12:00:00Z'
        where org_id = ${ids.org}::uuid and status = 'draft'`;
      const first = await documents.reviewList('auth', ids.org);
      expect(first).toMatchObject({
        reviewDays: 3,
        items: [
          expect.objectContaining({
            familyId: ids.family,
            subtotalMinor: 9000,
            flags: ['first_bill'],
          }),
        ],
      });
      // A flagged draft is neither bulk-approved nor auto-sent.
      await expect(documents.approveUnflagged('auth', ids.org)).resolves.toEqual({
        issued: [],
        skipped: [],
      });
      await documents.runOrg(ids.org, new Date('2027-02-09T12:00:00Z'));
      const draftId = first.items[0]!.documentId;
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: draftId } }),
      ).resolves.toMatchObject({ status: 'draft' });

      // With an earlier bill of the same size it is an ordinary month: once the
      // window ends it is sent as if approved, with the statement notice.
      await tx.billingDocument.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          kind: 'lessons_bill',
          status: 'issued',
          number: 90n,
          issuedAt: new Date('2027-01-04T00:00:00Z'),
          dueDate: new Date('2027-01-14T00:00:00Z'),
          periodMonth: new Date('2026-12-01T00:00:00Z'),
          subtotalMinor: 9000n,
          totalDueMinor: 9000n,
          generationKey: 'earlier-bill',
        },
      });
      expect((await documents.reviewList('auth', ids.org)).items[0]!.flags).toEqual([]);
      await documents.runOrg(ids.org, new Date('2027-02-06T12:00:00Z'));
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: draftId } }),
      ).resolves.toMatchObject({ status: 'draft' });
      await documents.runOrg(ids.org, new Date('2027-02-07T12:00:00Z'));
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: draftId } }),
      ).resolves.toMatchObject({ status: 'issued' });
      // TASK-023: approval sends the one family statement for the month.
      const [notice] = await tx.$queryRaw<
        Array<{ verb: string; statementMonth: string; documentIds: string[] }>
      >`
        select payload ->> 'verb' as verb, payload ->> 'statementMonth' as "statementMonth",
               array(select jsonb_array_elements_text(payload -> 'documentIds')) as "documentIds"
          from public.event_outbox
         where org_id = ${ids.org}::uuid and dedupe_key like 'billing_notice:statement:%'`;
      expect(notice).toMatchObject({ verb: 'billing.statement.ready' });
      expect(notice!.documentIds).toContain(draftId);
    }));

  it('holds last month’s pay-after bill for review, applies credit at issue, and settles a checkout payment', () =>
    inRollback('pay_after', async ({ documents, billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'goodwill',
        operation: { type: 'staff_adjustment', credit: 'paid', deltaMinor: 1000 },
        actor: { kind: 'staff', id: ids.staff },
        reason: 'Goodwill',
      });
      for (const start of JANUARY.slice(0, 2)) await charge(tx, ids, account.id, start);

      // After the 3-day completion cutoff in February: January is billed.
      await expect(
        documents.runOrg(ids.org, new Date('2027-02-04T12:00:00Z')),
      ).resolves.toBe(1);
      const { documents: drafts } = await documents.list('auth', ids.org, {
        status: 'draft',
      });
      expect(drafts).toEqual([
        expect.objectContaining({
          kind: 'lessons_bill',
          number: null,
          subtotalMinor: 9000,
        }),
      ]);
      // Families never see drafts.
      await expect(
        billing.document(ids.guardianAuth, ids.org, ids.family, drafts[0]!.id),
      ).rejects.toThrow('Document not found');

      await documents.issueDrafts('auth', ids.org, [drafts[0]!.id]);
      const issued = await documents.detail('auth', ids.org, drafts[0]!.id);
      expect(issued).toMatchObject({
        status: 'issued',
        number: 1,
        creditAppliedMinor: 1000,
        totalDueMinor: 8000,
        outstandingMinor: 8000,
      });
      expect(issued.lines.map((line) => [line.kind, line.amountMinor])).toEqual([
        ['lesson', 4500],
        ['lesson', 4500],
      ]);

      // The family pays by checkout; the webhook records it, then settlement runs.
      gateway.createFamilyCheckoutSession.mockResolvedValue({
        id: 'cs_family',
        url: 'https://checkout.stripe.test/cs_family',
      });
      const quote = await billing.quote(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        selection: { itemIds: [issued.id] },
      });
      await expect(
        billing.startPayment(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          selection: { itemIds: [issued.id] },
          quoteVersion: quote.quoteVersion,
          returnPath: '/org/billing',
        }),
      ).resolves.toEqual({
        kind: 'redirect',
        url: 'https://checkout.stripe.test/cs_family',
      });
      const payment = await tx.familyPayment.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(gateway.createFamilyCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ paymentId: payment.id, amountMinor: 8000 }),
      );
      // The page waits on the API, not the form (ADR-030); nobody else may read it.
      await expect(
        billing.checkoutState(ids.guardianAuth, ids.org, 'cs_family'),
      ).resolves.toEqual({ kind: 'payment', state: 'pending', bookingOutcome: null });
      await expect(
        billing.checkoutState(randomUUID(), ids.org, 'cs_family'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        billing.checkoutState(ids.guardianAuth, ids.org, 'cs_unknown'),
      ).rejects.toBeInstanceOf(NotFoundException);
      await recordFamilyPaymentResult(tx, 'acct_org', {
        outcome: 'paid',
        paymentId: payment.id,
        paymentIntentId: 'pi_family',
        amountMinor: 8000,
        currency: 'USD',
        customerId: 'cus_1',
      });
      await billing.settle(payment.id);
      await expect(billing.settle(payment.id)).resolves.toBeNull();
      await expect(
        billing.checkoutState(ids.guardianAuth, ids.org, 'cs_family'),
      ).resolves.toMatchObject({ kind: 'payment', state: 'settled' });

      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: issued.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        bill_settlement: 9000,
      });
    }));

  it('reports a booking payment started on our page to the family that booked it (ADR-030)', () =>
    inRollback('lesson_credit', async ({ billing }, tx, ids) => {
      await tx.$executeRaw`insert into public.booking_checkout_attempts
          (org_id, hold_id, payer_account_id, quote_version, currency, amount_minor,
           stripe_account_id, stripe_session_id)
        values (${ids.org}::uuid, ${ids.hold}::uuid, ${ids.guardian}::uuid, ${'a'.repeat(64)},
                'USD', 4500, 'acct_org', 'cs_booking')`;
      // The seeded hold was confirmed another way, so this unpaid page can't be paid.
      await expect(
        billing.checkoutState(ids.guardianAuth, ids.org, 'cs_booking'),
      ).resolves.toEqual({ kind: 'booking', state: 'expired', bookingOutcome: null });
      await expect(
        billing.checkoutState(randomUUID(), ids.org, 'cs_booking'),
      ).rejects.toBeInstanceOf(NotFoundException);
    }));

  it('charges a saved card for what is due once a day and pauses after repeated failures', () =>
    inRollback('pay_after', async ({ documents, billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await tx.$executeRaw`update public.org_billing_settings set month_end_review = 'auto_send'
        where org_id = ${ids.org}::uuid`;
      await charge(tx, ids, account.id, JANUARY[0]!);
      await documents.runOrg(ids.org, new Date('2027-02-04T12:00:00Z'));
      const bill = await tx.billingDocument.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(bill).toMatchObject({ status: 'issued', totalDueMinor: 4500n });
      await tx.$executeRaw`insert into public.org_payment_providers (org_id, provider, status, external_account_id, charges_enabled)
        values (${ids.org}::uuid, 'stripe', 'active', 'acct_org', true)`;
      await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_org',
          stripeCustomerId: 'cus_1',
          stripePaymentMethodId: 'pm_1',
          status: 'active',
          autopayConsentedByAccountId: ids.guardian,
          autopayConsentedAt: new Date('2027-01-01T00:00:00Z'),
          autopayConsentText: 'I agree',
        },
      });

      const due = bill.dueDate!;
      const day = (offset: number) =>
        new Date(due.getTime() + offset * 86_400_000 + 3_600_000);
      // Not due yet.
      await expect(billing.runAutopay(day(-1))).resolves.toEqual({
        autopayCharged: 0,
        autopayFailed: 0,
      });
      gateway.chargeSavedMethod.mockResolvedValue({
        id: '',
        status: 'failed',
        reason: 'Your card was declined.',
      });
      for (const offset of [0, 1, 2])
        await expect(billing.runAutopay(day(offset))).resolves.toEqual({
          autopayCharged: 0,
          autopayFailed: 1,
        });
      // At most one attempt a day: a second run the same day does nothing.
      await expect(
        billing.runAutopay(new Date(day(2).getTime() + 3 * 3_600_000)),
      ).resolves.toEqual({ autopayCharged: 0, autopayFailed: 0 });
      // Paused after three failures; the family sees it.
      await expect(billing.runAutopay(day(3))).resolves.toEqual({
        autopayCharged: 0,
        autopayFailed: 0,
      });
      expect(gateway.chargeSavedMethod).toHaveBeenCalledTimes(3);
      const summary = await billing.summary(ids.guardianAuth, ids.org, ids.family);
      expect(summary.accounts[0]!.savedCard).toMatchObject({
        last4: null,
        autopay: true,
        autopayPaused: true,
      });

      // Only the wording shown in the apps counts as consent.
      await expect(
        billing.setAutopay(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          enabled: true,
          consentText: 'I agree again',
        }),
      ).rejects.toThrow('terms have changed');

      // Re-consenting resumes it, and a successful charge settles the bill.
      await billing.setAutopay(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        enabled: true,
        consentText: AUTOPAY_CONSENT_TEXT,
      });
      // Consent given after the failures, on the sweep's clock.
      await tx.$executeRaw`update public.family_payment_methods set autopay_consented_at = ${day(3)}
        where org_id = ${ids.org}::uuid`;
      gateway.chargeSavedMethod.mockResolvedValue({
        id: 'pi_auto',
        status: 'succeeded',
        reason: null,
      });
      await expect(billing.runAutopay(day(4))).resolves.toEqual({
        autopayCharged: 1,
        autopayFailed: 0,
      });
      await expect(
        tx.billingDocument.findUniqueOrThrow({ where: { id: bill.id } }),
      ).resolves.toMatchObject({ status: 'paid' });
    }));

  it('turns autopay on only once the card accepted with it is saved, replacing the old card', () =>
    inRollback('pay_after', async ({ billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const old = await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_org',
          stripeCustomerId: 'cus_family',
          stripePaymentMethodId: 'pm_old',
          status: 'active',
          autopayConsentedByAccountId: ids.guardian,
          autopayConsentedAt: new Date('2027-01-01T00:00:00Z'),
          autopayConsentText: AUTOPAY_CONSENT_TEXT,
        },
      });
      gateway.createSetupSession.mockResolvedValue({
        id: `cs_${ids.org}`,
        url: 'https://checkout.stripe.test/setup',
      });
      const request = { currency: 'USD', returnPath: '/iconic/book' };
      await expect(
        billing.startCardSetup(ids.guardianAuth, ids.org, ids.family, {
          ...request,
          autopayConsentText: 'yes',
        }),
      ).rejects.toThrow('terms have changed');
      await billing.startCardSetup(ids.guardianAuth, ids.org, ids.family, {
        ...request,
        autopayConsentText: AUTOPAY_CONSENT_TEXT,
      });
      const pending = await tx.familyPaymentMethod.findFirstOrThrow({
        where: { orgId: ids.org, status: 'pending' },
      });
      await expect(
        billing.checkoutState(ids.guardianAuth, ids.org, `cs_${ids.org}`),
      ).resolves.toEqual({ kind: 'card', state: 'pending', bookingOutcome: null });
      expect(pending).toMatchObject({
        autopayConsentedByAccountId: ids.guardian,
        autopayConsentText: AUTOPAY_CONSENT_TEXT,
      });

      const saved = {
        methodId: pending.id,
        setupSessionId: `cs_${ids.org}`,
        setupIntentId: 'seti_1',
      };
      const card = {
        paymentMethodId: 'pm_new',
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
        country: 'LK',
      };
      const db = {
        $transaction: (run: (inner: Prisma.TransactionClient) => unknown) => run(tx),
      } as unknown as PrismaService;
      // Stripe can send the same event twice.
      await recordSavedPaymentMethod(db, 'acct_org', saved, card);
      await recordSavedPaymentMethod(db, 'acct_org', saved, card);

      await expect(
        tx.familyPaymentMethod.findUniqueOrThrow({ where: { id: old.id } }),
      ).resolves.toMatchObject({ status: 'removed', autopayConsentedAt: null });
      // ADR-035: the issuing country is kept for the regional currency check.
      await expect(
        tx.familyPaymentMethod.findUniqueOrThrow({ where: { id: pending.id } }),
      ).resolves.toMatchObject({ status: 'active', cardCountry: 'LK' });
      const summary = await billing.summary(ids.guardianAuth, ids.org, ids.family);
      expect(summary.accounts[0]!.savedCard).toMatchObject({
        last4: '4242',
        autopay: true,
      });
      await expect(
        billingAudit(tx).count({
          where: { orgId: ids.org, action: 'autopay_enabled', targetId: pending.id },
        }),
      ).resolves.toBe(1);
    }));

  it('keeps the card and starts auto-reload a week after the payment it was accepted with', () =>
    inRollback('lesson_credit', async ({ billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await tx.$executeRaw`insert into public.org_payment_providers (org_id, provider, status, external_account_id, charges_enabled)
        values (${ids.org}::uuid, 'stripe', 'active', 'acct_org', true)`;
      // Autopay is already on for the card this payment replaces.
      const old = await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_org',
          stripeCustomerId: 'cus_family',
          stripePaymentMethodId: 'pm_old',
          status: 'active',
          autopayConsentedByAccountId: ids.guardian,
          autopayConsentedAt: new Date('2027-01-01T00:00:00Z'),
          autopayConsentText: AUTOPAY_CONSENT_TEXT,
        },
      });
      const amounts = {
        thresholdMinor: 8_000,
        reloadMinor: 2_000,
        weeklyCapMinor: 4_000,
      };
      const request = { currency: 'USD', amountMinor: 3_000, returnPath: '/i/billing' };
      const accepted = {
        ...request,
        autoReload: {
          ...amounts,
          consentText: autoReloadConsentText({ currency: 'USD', ...amounts }),
        },
      };
      await expect(
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, {
          ...accepted,
          autoReload: { ...accepted.autoReload, reloadMinor: 9_000 },
        }),
      ).rejects.toThrow('terms have changed');

      const page = (id: string) => ({
        id: `${id}_${ids.org}`,
        url: `https://checkout.example/${id}`,
      });
      gateway.createFamilyCheckoutSession.mockResolvedValueOnce(page('cs_plain'));
      await billing.addCredit(ids.guardianAuth, ids.org, ids.family, request);
      // Ticking auto-reload afterwards replaces the open page, which would not save it.
      gateway.openCheckoutSession.mockResolvedValue(page('cs_plain'));
      gateway.expireCheckoutSession.mockResolvedValue(true);
      gateway.createFamilyCheckoutSession.mockResolvedValueOnce(page('cs_saving'));
      await expect(
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, accepted),
      ).resolves.toEqual({ kind: 'redirect', url: 'https://checkout.example/cs_saving' });
      const pending = await tx.familyPaymentMethod.findFirstOrThrow({
        where: { orgId: ids.org, status: 'pending' },
      });
      expect(gateway.createFamilyCheckoutSession).toHaveBeenLastCalledWith(
        expect.objectContaining({ saveCardMethodId: pending.id }),
      );
      // The same choices again return the same page.
      gateway.openCheckoutSession.mockResolvedValue(page('cs_saving'));
      await expect(
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, accepted),
      ).resolves.toEqual({ kind: 'redirect', url: 'https://checkout.example/cs_saving' });
      // Nothing is on until Stripe reports the payment.
      await expect(
        tx.familyAutoReloadSetting.count({ where: { billingAccountId: account.id } }),
      ).resolves.toBe(0);

      const db = {
        $transaction: (run: (inner: Prisma.TransactionClient) => unknown) => run(tx),
      } as unknown as PrismaService;
      const saved = {
        methodId: pending.id,
        setupSessionId: `cs_saving_${ids.org}`,
        paymentIntentId: 'pi_credit',
      };
      const card = {
        paymentMethodId: 'pm_new',
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
        country: 'US',
      };
      await recordSavedPaymentMethod(db, 'acct_org', saved, card);
      await recordSavedPaymentMethod(db, 'acct_org', saved, card);

      await expect(
        tx.familyPaymentMethod.findUniqueOrThrow({ where: { id: old.id } }),
      ).resolves.toMatchObject({ status: 'removed', autopayConsentedAt: null });
      // Checkout didn't ask about autopay because it was on, so it stays on.
      await expect(
        tx.familyPaymentMethod.findUniqueOrThrow({ where: { id: pending.id } }),
      ).resolves.toMatchObject({
        status: 'active',
        pendingAutoReload: null,
        autopayConsentText: AUTOPAY_CONSENT_TEXT,
        autopayConsentedAt: new Date('2027-01-01T00:00:00Z'),
      });
      const setting = await tx.familyAutoReloadSetting.findUniqueOrThrow({
        where: { billingAccountId: account.id },
      });
      expect(setting).toMatchObject({
        enabled: true,
        reloadMinor: 2_000n,
        consentedByAccountId: ids.guardian,
        consentText: accepted.autoReload.consentText,
      });
      await expect(
        billingAudit(tx).count({
          where: { orgId: ids.org, action: 'auto_reload_enabled', targetId: account.id },
        }),
      ).resolves.toBe(1);

      // Credit is already below the threshold, but the first charge waits a week.
      gateway.chargeSavedMethod.mockResolvedValue({
        id: 'pi_reload',
        status: 'succeeded',
        reason: null,
      });
      const at = (days: number) => new Date(Date.now() + days * 24 * 60 * 60_000);
      await expect(billing.runAutoReload(at(6))).resolves.toMatchObject({
        autoReloadCharged: 0,
      });
      await expect(billing.runAutoReload(at(8))).resolves.toMatchObject({
        autoReloadCharged: 1,
      });
    }));

  it('adds credit through checkout and auto-reloads within the weekly maximum, pausing after failures', () =>
    inRollback('lesson_credit', async ({ billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await tx.$executeRaw`insert into public.org_payment_providers (org_id, provider, status, external_account_id, charges_enabled)
        values (${ids.org}::uuid, 'stripe', 'active', 'acct_org', true)`;

      // Add credit: within the organization's bounds, one credit item, settled as credit.
      await expect(
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          amountMinor: 500,
          returnPath: '/i/billing',
        }),
      ).rejects.toThrow(/minimum/);
      gateway.createFamilyCheckoutSession.mockResolvedValue({
        id: 'cs_credit',
        url: 'https://checkout.example/credit',
      });
      await expect(
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          amountMinor: 3_000,
          returnPath: '/i/billing',
        }),
      ).resolves.toEqual({ kind: 'redirect', url: 'https://checkout.example/credit' });
      const checkout = await tx.familyPayment.findFirstOrThrow({
        where: { billingAccountId: account.id, origin: 'checkout' },
      });
      await tx.familyPayment.update({
        where: { id: checkout.id },
        data: {
          status: 'paid',
          paidAt: new Date('2027-01-31T12:00:00Z'),
          stripePaymentIntentId: 'pi_credit',
        },
      });
      await billing.settle(checkout.id);
      await expect(readBalances(tx, account.id)).resolves.toMatchObject({
        paid_available: 3_000,
      });

      // Auto-reload needs a saved card and the consent naming its amounts.
      const amounts = {
        thresholdMinor: 8_000,
        reloadMinor: 2_000,
        weeklyCapMinor: 4_000,
      };
      await expect(
        billing.setAutoReload(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          enabled: true,
          ...amounts,
          consentText: autoReloadConsentText({ currency: 'USD', ...amounts }),
        }),
      ).rejects.toThrow(/Save a card/);
      await tx.familyPaymentMethod.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          provider: 'stripe',
          stripeAccountId: 'acct_org',
          stripeCustomerId: 'cus_1',
          stripePaymentMethodId: 'pm_1',
          status: 'active',
          createdAt: new Date('2027-01-01T00:00:00Z'),
        },
      });
      await expect(
        billing.setAutoReload(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          enabled: true,
          ...amounts,
          consentText: 'I agree',
        }),
      ).rejects.toThrow(/consent/);
      await expect(
        billing.setAutoReload(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          enabled: true,
          ...amounts,
          weeklyCapMinor: 300_000,
          consentText: autoReloadConsentText({
            currency: 'USD',
            ...amounts,
            weeklyCapMinor: 300_000,
          }),
        }),
      ).rejects.toThrow(/organization allows/);
      await billing.setAutoReload(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        enabled: true,
        ...amounts,
        consentText: autoReloadConsentText({ currency: 'USD', ...amounts }),
      });
      const start = new Date('2027-02-01T12:00:00Z');
      await tx.$executeRaw`update public.family_auto_reload_settings set consented_at = ${start}
        where billing_account_id = ${account.id}::uuid`;
      const day = (offset: number, hours = 0) =>
        new Date(start.getTime() + offset * 86_400_000 + (hours + 1) * 3_600_000);

      gateway.chargeSavedMethod.mockImplementation(async ({ paymentId }) => ({
        id: `pi_${paymentId}`,
        status: 'succeeded',
        reason: null,
      }));
      // Below the threshold: reload once; a second run the same day waits.
      await expect(billing.runAutoReload(day(0))).resolves.toEqual({
        autoReloadCharged: 1,
        autoReloadFailed: 0,
      });
      await expect(billing.runAutoReload(day(0, 2))).resolves.toEqual({
        autoReloadCharged: 0,
        autoReloadFailed: 0,
      });
      await expect(billing.runAutoReload(day(1))).resolves.toMatchObject({
        autoReloadCharged: 1,
      });
      await expect(readBalances(tx, account.id)).resolves.toMatchObject({
        paid_available: 7_000,
      });
      // Spend credit back below the threshold: the weekly maximum stops a third reload.
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'test:spend',
        operation: { type: 'applied_to_bill', amountMinor: 4_000 },
        actor: { kind: 'system', id: null },
        requestSource: 'test',
      });
      await expect(billing.runAutoReload(day(2))).resolves.toMatchObject({
        autoReloadCharged: 0,
      });
      expect(gateway.chargeSavedMethod).toHaveBeenCalledTimes(2);
      expect(gateway.chargeSavedMethod).toHaveBeenLastCalledWith(
        expect.objectContaining({ amountMinor: 2_000, paymentMethodId: 'pm_1' }),
      );
      const reloads = await tx.familyPayment.findMany({
        where: { billingAccountId: account.id, origin: 'auto_reload' },
      });
      expect(reloads.map((row) => [row.status, row.settledAt !== null])).toEqual([
        ['paid', true],
        ['paid', true],
      ]);

      // Failures count from the last success, so keep it on this test's calendar.
      await tx.$executeRaw`update public.family_payments set paid_at = created_at
        where billing_account_id = ${account.id}::uuid and origin = 'auto_reload'`;

      // A week after the first reload there is room again; three failures pause it.
      gateway.chargeSavedMethod.mockImplementation(async () => ({
        id: '',
        status: 'failed',
        reason: 'Your card was declined.',
      }));
      for (const offset of [8, 9, 10])
        await expect(billing.runAutoReload(day(offset))).resolves.toEqual({
          autoReloadCharged: 0,
          autoReloadFailed: 1,
        });
      await expect(billing.runAutoReload(day(11))).resolves.toMatchObject({
        autoReloadFailed: 0,
      });
      expect(gateway.chargeSavedMethod).toHaveBeenCalledTimes(5);

      // Removing the card turns auto-reload off.
      const method = await tx.familyPaymentMethod.findFirstOrThrow({
        where: { billingAccountId: account.id, status: 'active' },
      });
      const summary = await billing.removeCard(
        ids.guardianAuth,
        ids.org,
        ids.family,
        method.id,
      );
      expect(summary.accounts[0]!.autoReload).toMatchObject({
        enabled: false,
        reloadMinor: 2_000,
      });
      expect(summary.accounts[0]!.creditLimits).toMatchObject({
        topUpMinMinor: 1_000,
        topUpMaxMinor: 100_000,
      });
    }));

  it('charges a card exactly the amount, with nothing added, even with a tax rate (ADR-040 §6)', () =>
    inRollback('lesson_credit', async ({ billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      await tx.tutoringPricingSetting.create({
        data: {
          orgId: ids.org,
          kind: 'tax_rate',
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01'),
          amount: 1000,
          label: 'GST',
          taxInclusive: false,
        },
      });
      gateway.createFamilyCheckoutSession.mockResolvedValueOnce({
        id: 'cs_fee',
        url: 'https://checkout.example/fee',
      });
      const addCredit = () =>
        billing.addCredit(ids.guardianAuth, ids.org, ids.family, {
          currency: 'USD',
          amountMinor: 3_000,
          returnPath: '/i/billing',
        });

      await addCredit();
      const charged = await tx.familyPayment.findFirstOrThrow({
        where: { billingAccountId: account.id, status: 'open' },
      });
      expect(charged).toMatchObject({ amountMinor: 3_000n });
      expect(charged).not.toHaveProperty('cardFeeMinor');
      expect(gateway.createFamilyCheckoutSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          amountMinor: 3_000,
          lines: [{ name: 'Account credit', amountMinor: 3_000 }],
        }),
      );
      const summary = await billing.summary(ids.guardianAuth, ids.org, ids.family);
      expect(summary).not.toHaveProperty('cardFees');

      // Stripe must report the amount itself; anything more is refused.
      await expect(
        recordFamilyPaymentResult(tx, 'acct_org', {
          outcome: 'paid',
          paymentId: charged.id,
          paymentIntentId: 'pi_fee',
          amountMinor: 3_129,
          currency: 'USD',
          customerId: 'cus_1',
        }),
      ).rejects.toThrow(/does not match/);
      await recordFamilyPaymentResult(tx, 'acct_org', {
        outcome: 'paid',
        paymentId: charged.id,
        paymentIntentId: 'pi_fee',
        amountMinor: 3_000,
        currency: 'USD',
        customerId: 'cus_1',
      });
      await billing.settle(charged.id);
      await expect(readBalances(tx, account.id)).resolves.toMatchObject({
        paid_available: 3_000,
      });
    }));

  it('rebuilds a voided bill, pays a bill from its own payment, and lists a double payment until staff reconcile it', () =>
    inRollback('pay_after', async ({ documents, billing }, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      for (const start of JANUARY.slice(0, 2)) await charge(tx, ids, account.id, start);
      const february = new Date('2027-02-04T12:00:00Z');

      // A voided draft releases its generation key: the next run rebuilds it.
      await documents.runOrg(ids.org, february);
      const [first] = (await documents.list('auth', ids.org, { status: 'draft' }))
        .documents;
      await documents.voidDocument('auth', ids.org, first!.id, 'Outcome fixed');
      await expect(documents.runOrg(ids.org, february)).resolves.toBe(1);
      const [rebuilt] = (await documents.list('auth', ids.org, { status: 'draft' }))
        .documents;
      expect(rebuilt).toMatchObject({ subtotalMinor: 9000 });
      expect(rebuilt!.id).not.toBe(first!.id);

      // A bulk approval with an already-issued id reports it instead of failing.
      await expect(
        documents.issueDrafts('auth', ids.org, [rebuilt!.id, rebuilt!.id]),
      ).resolves.toEqual({ issued: [rebuilt!.id], skipped: [rebuilt!.id] });

      // Earlier credit bought after the bill was issued stays refundable.
      const earlier = await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'earlier-purchase',
        operation: { type: 'purchase', amountMinor: 2000 },
        actor: { kind: 'stripe', id: null },
      });

      // The family opens checkout for the bill, then staff record a bank transfer for it.
      gateway.createFamilyCheckoutSession.mockResolvedValue({
        id: 'cs_double',
        url: 'https://checkout.stripe.test/cs_double',
      });
      const quote = await billing.quote(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        selection: { itemIds: [rebuilt!.id] },
      });
      await billing.startPayment(ids.guardianAuth, ids.org, ids.family, {
        currency: 'USD',
        selection: { itemIds: [rebuilt!.id] },
        quoteVersion: quote.quoteVersion,
        returnPath: '/org/billing',
      });
      const checkout = await tx.familyPayment.findFirstOrThrow({
        where: { orgId: ids.org, origin: 'checkout' },
      });
      await billing.recordExternalPayment('auth', ids.org, ids.family, {
        currency: 'USD',
        selection: { itemIds: [rebuilt!.id] },
        quoteVersion: quote.quoteVersion,
        amountMinor: 9000,
        externalReference: 'BANK-2',
      });

      // CON-004: the bill is paid from the transfer, not from the earlier credit.
      const transfer = await tx.familyPayment.findFirstOrThrow({
        where: { orgId: ids.org, origin: 'staff_record' },
      });
      const [item] = await tx.familyPaymentItem.findMany({
        where: { paymentId: transfer.id },
      });
      const allocations = await tx.$queryRaw<Array<{ source: string; amount: bigint }>>`
        select source_posting_id as source, amount from public.billing_credit_allocations
         where target_posting_id = ${item!.ledgerPostingId}::uuid
      `;
      expect(allocations).toEqual([
        { source: transfer.purchasePostingId, amount: 9000n },
      ]);
      expect(
        await tx.$queryRaw<Array<{ total: bigint | null }>>`
          select sum(amount)::bigint as total from public.billing_credit_allocations
           where source_posting_id = ${earlier.postingId}::uuid
        `,
      ).toEqual([{ total: null }]);

      // The checkout is paid too: its money has nothing left to pay and becomes
      // credit, which staff see until they record what they did.
      await recordFamilyPaymentResult(tx, 'acct_org', {
        outcome: 'paid',
        paymentId: checkout.id,
        paymentIntentId: 'pi_double',
        amountMinor: 9000,
        currency: 'USD',
        customerId: 'cus_1',
      });
      await billing.settle(checkout.id);
      const { exceptions } = await billing.paymentExceptions('auth', ids.org);
      expect(exceptions).toEqual([
        expect.objectContaining({
          paymentId: checkout.id,
          kinds: ['unapplied_remainder'],
          unappliedMinor: 9000,
        }),
      ]);
      await billing.reconcilePayment('auth', ids.org, checkout.id, {
        note: 'Refunded the duplicate card payment',
      });
      await expect(billing.paymentExceptions('auth', ids.org)).resolves.toEqual({
        exceptions: [],
      });
      await expect(
        billing.reconcilePayment('auth', ids.org, checkout.id, { note: 'Again' }),
      ).rejects.toThrow('Already reconciled');
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 11000,
        bill_settlement: 9000,
      });
    }));
});

type Fixture = Awaited<ReturnType<typeof seed>>;

async function charge(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  billingAccountId: string,
  start: Date,
) {
  await tx.$executeRaw`
    insert into public.lesson_charges
      (org_id, enrollment_id, occurrence_key, version, schedule_id, learner_profile_id,
       tutor_profile_id, classroom_id, billing_family_id, billing_account_id, currency,
       billing_date, payment_option, outcome, scheduled_minutes, charge_minutes,
       family_price_minor, tutor_pay_minor, margin_minor, pricing, inputs_fingerprint, actor_kind)
    values (${ids.org}::uuid, ${ids.enrollment}::uuid, ${start}, 1, ${ids.schedule}::uuid,
            ${ids.learner}::uuid, ${ids.tutor}::uuid, ${ids.classroom}::uuid, ${ids.family}::uuid,
            ${billingAccountId}::uuid, 'USD', ${start.toISOString().slice(0, 10)}::date,
            'pay_after', 'billable', 60, 60, 4500, 4000, 500, '{}'::jsonb, 'fingerprint', 'system')
  `;
}

async function seed(
  tx: Prisma.TransactionClient,
  paymentOption: 'lesson_credit' | 'pay_after',
) {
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
    hold: randomUUID(),
    enrollment: randomUUID(),
    classroom: randomUUID(),
    schedule: randomUUID(),
  };
  const policy = { billingTimezone: 'UTC', baseMinutes: 60, noShowBillable: true };
  const firstPurchase = paymentOption === 'lesson_credit' ? 'first_lesson' : null;
  await tx.$executeRaw`insert into auth.users (id, email) values (${ids.guardianAuth}::uuid, ${ids.guardianAuth + '@example.invalid'})`;
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Family billing spec', ${'family-billing-spec-' + ids.org})`;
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
  // Written before the booking was quoted, so they price it whatever today's date is.
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount, created_at)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2026-12-01', 4000, '2026-12-01')`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit, created_at)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2026-12-01', 500, 'fixed', '2026-12-01')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${JANUARY[0]}, ${minutesAfter(JANUARY[0]!, 60)}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id, created_at)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, ${paymentOption}, ${firstPurchase}, 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
      'confirmed', '2026-12-10T01:00:00Z', now(), 'staff', ${ids.staff}::uuid, '2026-12-10T00:00:00Z')`;
  await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
      confirmed_by_account_id, confirmation_method, accepted_terms_version, paying_guardian_account_id,
      classroom_id, provisioning_status, provisioned_at)
    values (${ids.enrollment}::uuid, ${ids.org}::uuid, ${ids.hold}::uuid, ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, ${paymentOption}, ${firstPurchase}, '2027-01-01',
      ${JSON.stringify(policy)}::jsonb, '{}'::jsonb, 'staff', ${ids.staff}::uuid, 'staff_phone_terms', 'terms-v1', ${ids.guardian}::uuid,
      ${ids.classroom}::uuid, 'provisioned', now())`;
  return ids;
}
