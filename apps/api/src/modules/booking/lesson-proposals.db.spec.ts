/**
 * ADR-032 §3 against a real Postgres with the Supabase migrations applied: a tutor
 * proposes extra lessons, the family accepts some or all, and pays first when its
 * credit doesn't cover them. Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest lesson-proposals.db
 *
 * Each test runs in one rolled-back transaction.
 */
import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ClassroomActivationService } from '@iconicedu/api/modules/booking/classroom-activation.service';
import { FamilyPaymentObservers } from '@iconicedu/api/modules/payments/paid-checkout-observers';
import type { PaymentProvidersService } from '@iconicedu/api/modules/payments/payment-providers.service';
import type { StripePaymentProvider } from '@iconicedu/api/modules/payments/stripe/stripe-payment-provider';
import { recordFamilyPaymentResult } from '@iconicedu/api/modules/payments/verified-family-payment';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import type { ReminderReconcileService } from '@iconicedu/api/modules/reminders/reminder-reconcile.service';
import {
  fixedOccurrences,
  Rollback,
  scopedClient,
  seedExistingClassroom,
  type ExistingClassroom,
  type Tx,
} from '../../../test/existing-classroom.db-fixture';
import { readBalances } from '../billing/credit-ledger.repository';
import { FamilyBillingService } from '../billing/family-billing.service';
import { ExtraLessonsService } from './extra-lessons.service';
import { LessonProposalsService } from './lesson-proposals.service';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

// Calendar occupancy is read through Supabase; without it the calendar reads as empty.
jest.mock('@iconicedu/api/lib/supabase/service', () => {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jest.requireActual('@iconicedu/api/lib/supabase/service');
  }
  const empty = Promise.resolve({ data: [], error: null });
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'in', 'is', 'order'])
    chain[method] = () => chain;
  chain.returns = () => empty;
  chain.then = (resolve: (value: unknown) => unknown) => empty.then(resolve);
  return { createSupabaseServiceClient: () => chain };
});

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

const YEAR = new Date().getUTCFullYear() + 1;
const at = (iso: string) => new Date(iso);
/** Tuesdays at 17:00 UTC: the weekly class. */
const WEEKLY = Array.from({ length: 31 }, (_, day) =>
  at(`${YEAR}-01-${String(day + 1).padStart(2, '0')}T17:00:00.000Z`),
).filter((date) => date.getUTCDay() === 2);
/** Monday 4 January, noon UTC. */
const NOW = at(`${YEAR}-01-04T12:00:00.000Z`);
const THURSDAY = `${YEAR}-01-07T10:00:00.000Z`;
const FRIDAY = `${YEAR}-01-08T10:00:00.000Z`;
const SATURDAY = `${YEAR}-01-09T10:00:00.000Z`;

type Ids = ExistingClassroom & { tutorAuth: string; enrollmentId: string };

interface Services {
  proposals: LessonProposalsService;
  billing: FamilyBillingService;
}

describeDb('tutor-proposed extra lessons (database)', () => {
  let prisma: PrismaClient;
  const reminders = {
    reconcileAllSchedulesForLearningSpace: jest.fn().mockResolvedValue({}),
  };
  const gateway = {
    createFamilyCheckoutSession: jest.fn(),
    ensureCustomer: jest.fn().mockResolvedValue('cus_family'),
    openCheckoutSession: jest.fn(),
  };

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());
  beforeEach(() => jest.clearAllMocks());

  async function inRollback(
    run: (services: Services, tx: Tx, ids: Ids) => Promise<void>,
    paymentOption: 'lesson_credit' | 'pay_after' = 'lesson_credit',
  ) {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const seeded = await seedExistingClassroom(tx, { firstLessonAt: WEEKLY[0]! });
          const scoped = scopedClient(tx);
          requireBillingStaff.mockResolvedValue(seeded.staff);
          // The classroom's weekly rule, and the tutor's hours: 10:00 UTC every day.
          await tx.$executeRaw`insert into public.class_schedule_recurrence
              (org_id, schedule_id, frequency, interval, timezone, raw_rrule, byminute, byhour, byday)
            values (${seeded.org}::uuid, ${seeded.schedule}::uuid, 'weekly', 1, 'UTC',
                    'FREQ=WEEKLY;BYMINUTE=0;BYHOUR=17;BYDAY=TU;WKST=MO',
                    array[0], array[17], array['TU']::public.rrule_byday[])`;
          await tx.$executeRaw`insert into public.class_schedule_participants
              (org_id, schedule_id, profile_id, role)
            values (${seeded.org}::uuid, ${seeded.schedule}::uuid, ${seeded.tutor}::uuid, 'educator'),
                   (${seeded.org}::uuid, ${seeded.schedule}::uuid, ${seeded.learner}::uuid, 'child')`;
          await tx.$executeRaw`update public.profiles set timezone = 'UTC', display_name = 'Tia'
            where org_id = ${seeded.org}::uuid and id = ${seeded.tutor}::uuid`;
          const hours = JSON.stringify(
            Object.fromEntries(
              ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, [10]]),
            ),
          );
          await tx.$executeRaw`insert into public.educator_availabilities
              (org_id, profile_id, class_types, availability)
            values (${seeded.org}::uuid, ${seeded.tutor}::uuid, array['one-one'], ${hours}::jsonb)`;
          const tutorAuth = randomUUID();
          await tx.$executeRaw`insert into auth.users (id, email)
            values (${tutorAuth}::uuid, ${tutorAuth + '@example.invalid'})`;
          await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid,
              status = 'active'
            where id = ${seeded.tutorAccount}::uuid`;
          const activation = new ClassroomActivationService(scoped);
          activation.useOccurrenceLister(fixedOccurrences(WEEKLY));
          await activation.activate('auth', seeded.org, seeded.classroom, {
            billingFamilyId: seeded.family,
            billingStartDate: `${YEAR}-01-01`,
            legacyCollectionClosed: true,
            reason: 'Moving the family off the legacy payment link',
            paymentOption,
            ...(paymentOption === 'lesson_credit'
              ? { openingCreditMinor: 6000, openingCreditReference: 'legacy-balance' }
              : { termsVersion: 'terms-v1', payingGuardianAccountId: seeded.guardian }),
          });
          const enrollment = await tx.tutoringEnrollment.findFirstOrThrow({
            where: { orgId: seeded.org },
          });
          const extraLessons = new ExtraLessonsService(
            scoped as unknown as PrismaService,
            reminders as unknown as ReminderReconcileService,
          );
          extraLessons.now = () => NOW;
          const billing = new FamilyBillingService(
            scoped as unknown as PrismaService,
            {
              requireStripeCheckoutAccount: jest.fn().mockResolvedValue('acct_org'),
              checkoutClient: jest.fn().mockResolvedValue(null),
            } as unknown as PaymentProvidersService,
            { gateway } as unknown as StripePaymentProvider,
            new FamilyPaymentObservers(),
          );
          const proposals = new LessonProposalsService(
            scoped as unknown as PrismaService,
            extraLessons,
            billing,
            new FamilyPaymentObservers(),
          );
          proposals.now = () => NOW;
          await run({ proposals, billing }, tx, {
            ...seeded,
            tutorAuth,
            enrollmentId: enrollment.id,
          });
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 120_000 },
      ),
    ).rejects.toThrow(Rollback);
  }

  const allow = (
    tx: Tx,
    ids: Ids,
    enabled: boolean | null,
    settings: Record<string, unknown> = {},
  ) =>
    // clock_timestamp: the test's one transaction would give every rule the same now().
    tx.$executeRaw`insert into public.tutor_option_rules
        (org_id, option, scope, enabled, settings, created_by_account_id, effective_from, created_at)
      values (${ids.org}::uuid, 'extra_lessons', 'organization', ${enabled},
              ${JSON.stringify(settings)}::jsonb, ${ids.staff}::uuid,
              clock_timestamp(), clock_timestamp())`;

  const notices = (tx: Tx, ids: Ids) =>
    // One transaction gives every notice the same time: compare them as a set.
    tx.$queryRaw<Array<{ verb: string }>>`
      select payload->>'verb' as verb from public.event_outbox
       where org_id = ${ids.org}::uuid and payload->>'verb' like 'billing.lesson_proposal.%'
    `.then((rows) => rows.map((row) => row.verb).sort());

  const activeClaims = (tx: Tx, ids: Ids) =>
    tx.$queryRaw<Array<{ count: bigint }>>`
      select count(*) as count from public.booking_occurrence_claims
       where org_id = ${ids.org}::uuid and proposal_time_id is not null and active
    `.then(([row]) => Number(row!.count));

  const propose = (
    proposals: LessonProposalsService,
    ids: Ids,
    startAts: string[],
    key = 'p-1',
  ) =>
    proposals.propose(ids.tutorAuth, ids.org, ids.enrollmentId, {
      startAts,
      note: 'Exam next week',
      operationKey: `proposal-${key}`,
    });

  it('is refused until the academy turns it on', () =>
    inRollback(async ({ proposals }, _tx, ids) => {
      await expect(
        proposals.tutorOptions(ids.tutorAuth, ids.org, ids.enrollmentId),
      ).resolves.toMatchObject({ unavailable: 'not_allowed', options: [] });
      await expect(propose(proposals, ids, [THURSDAY])).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(proposals.tutorList(ids.tutorAuth, ids.org)).resolves.toMatchObject({
        classrooms: [{ enrollmentId: ids.enrollmentId, allowed: false }],
        proposals: [],
      });
    }));

  it('holds the times, and the family accepts one from credit; the other is freed', () =>
    inRollback(async ({ proposals }, tx, ids) => {
      await allow(tx, ids, true);
      const options = await proposals.tutorOptions(
        ids.tutorAuth,
        ids.org,
        ids.enrollmentId,
      );
      // The family's 24-hour notice: from 10:00 on Wednesday 6 January.
      expect(options.options[0]).toEqual({
        startAt: `${YEAR}-01-06T10:00:00.000Z`,
        endAt: `${YEAR}-01-06T11:00:00.000Z`,
        weekUsed: 0,
      });
      expect(options.settings).toEqual({
        weeklyLimit: 5,
        lookAheadDays: 60,
        staffApproval: false,
        payAfterUpfront: false,
      });

      const proposed = await propose(proposals, ids, [FRIDAY, THURSDAY]);
      expect(proposed).toMatchObject({
        status: 'awaiting_family',
        note: 'Exam next week',
        // The family's notice before the first lesson: 10:00 Wednesday.
        expiresAt: `${YEAR}-01-06T10:00:00.000Z`,
        times: [
          { startAt: THURSDAY, status: 'proposed', priceMinor: null },
          { startAt: FRIDAY, status: 'proposed', priceMinor: null },
        ],
      });
      // A retry with the same key is the same proposal.
      await expect(propose(proposals, ids, [FRIDAY, THURSDAY])).resolves.toMatchObject({
        proposalId: proposed.proposalId,
      });
      expect(await activeClaims(tx, ids)).toBe(2);
      // Held: no longer offered to the tutor, or anyone.
      const after = await proposals.tutorOptions(
        ids.tutorAuth,
        ids.org,
        ids.enrollmentId,
      );
      expect(after.options.map((option) => option.startAt)).not.toContain(THURSDAY);
      expect(after.options.find((option) => option.startAt === SATURDAY)?.weekUsed).toBe(
        2,
      );

      const family = await proposals.familyList(ids.guardianAuth, ids.org, ids.family);
      expect(family.proposals).toHaveLength(1);
      expect(family.proposals[0]).toMatchObject({
        tutorName: 'Tia',
        canAnswer: true,
        creditAvailableMinor: 6000,
        paysOnAcceptance: false,
        times: [{ priceMinor: 4500 }, { priceMinor: 4500 }],
      });

      const thursday = proposed.times[0]!.timeId;
      const accepted = await proposals.accept(
        ids.guardianAuth,
        ids.org,
        ids.family,
        proposed.proposalId,
        { timeIds: [thursday], returnPath: '/org/billing' },
      );
      expect(accepted).toMatchObject({
        outcome: 'booked',
        proposal: {
          status: 'accepted',
          canAnswer: false,
          times: [
            { startAt: THURSDAY, status: 'booked' },
            { startAt: FRIDAY, status: 'released' },
          ],
        },
      });
      expect(await activeClaims(tx, ids)).toBe(0);
      const extra = await tx.tutoringExtraLesson.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(extra).toMatchObject({
        bookedBy: 'tutor',
        startAt: at(THURSDAY),
        reservedMinor: BigInt(4500),
      });
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({ paid_available: 1500 });
      expect(reminders.reconcileAllSchedulesForLearningSpace).toHaveBeenCalledWith(
        ids.org,
        ids.classroom,
      );
      expect(await notices(tx, ids)).toEqual([
        'billing.lesson_proposal.accepted',
        'billing.lesson_proposal.received',
      ]);
      // Answered: a second answer is refused.
      await expect(
        proposals.decline(ids.guardianAuth, ids.org, ids.family, proposed.proposalId, {}),
      ).rejects.toBeInstanceOf(ConflictException);
    }));

  it('asks for what credit doesn’t cover, and books when the payment arrives', () =>
    inRollback(async ({ proposals, billing }, tx, ids) => {
      await allow(tx, ids, true);
      gateway.createFamilyCheckoutSession.mockResolvedValue({
        id: 'cs_proposal',
        url: 'https://checkout.stripe.test/cs_proposal',
      });
      const proposed = await propose(proposals, ids, [THURSDAY, FRIDAY]);
      const input = {
        timeIds: proposed.times.map((time) => time.timeId),
        returnPath: '/org/billing',
      };
      const result = await proposals.accept(
        ids.guardianAuth,
        ids.org,
        ids.family,
        proposed.proposalId,
        input,
      );
      // 9,000 for two lessons, 6,000 of it from credit.
      expect(result).toMatchObject({
        outcome: 'payment_required',
        amountMinor: 3000,
        proposal: { status: 'awaiting_payment', canAnswer: true },
      });
      const first = await tx.familyPayment.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(gateway.createFamilyCheckoutSession).toHaveBeenCalledWith(
        expect.objectContaining({ paymentId: first.id, amountMinor: 3000 }),
      );
      // Still held while the family pays; nothing booked yet.
      expect(await activeClaims(tx, ids)).toBe(2);
      expect(await tx.tutoringExtraLesson.count({ where: { orgId: ids.org } })).toBe(0);
      // Leaving the payment page and coming back opens the same payment.
      gateway.openCheckoutSession.mockResolvedValueOnce({
        id: 'cs_proposal',
        url: 'https://checkout.stripe.test/cs_proposal',
      });
      await proposals.accept(
        ids.guardianAuth,
        ids.org,
        ids.family,
        proposed.proposalId,
        input,
      );
      expect(await tx.familyPayment.count({ where: { orgId: ids.org } })).toBe(1);
      // A page that has closed is replaced: a new payment for what's still due.
      gateway.openCheckoutSession.mockResolvedValueOnce(null);
      gateway.createFamilyCheckoutSession.mockResolvedValueOnce({
        id: 'cs_proposal_2',
        url: 'https://checkout.stripe.test/cs_proposal_2',
      });
      await expect(
        proposals.accept(
          ids.guardianAuth,
          ids.org,
          ids.family,
          proposed.proposalId,
          input,
        ),
      ).resolves.toMatchObject({ outcome: 'payment_required', amountMinor: 3000 });
      const payments = await tx.familyPayment.findMany({
        where: { orgId: ids.org },
        orderBy: { createdAt: 'asc' },
      });
      expect(payments.map((row) => row.status).sort()).toEqual(['expired', 'open']);
      const payment = payments.find((row) => row.status === 'open')!;
      // While paying, nobody can call it off.
      await expect(
        proposals.withdrawByTutor(ids.tutorAuth, ids.org, proposed.proposalId),
      ).rejects.toBeInstanceOf(ConflictException);

      // Not paid yet: nothing to book.
      await expect(proposals.settlePayment(payment.id)).resolves.toBeNull();
      await recordFamilyPaymentResult(tx, 'acct_org', {
        outcome: 'paid',
        paymentId: payment.id,
        paymentIntentId: 'pi_proposal',
        amountMinor: 3000,
        currency: 'USD',
        customerId: 'cus_1',
      });
      await expect(proposals.settlePayment(payment.id)).resolves.toMatchObject({
        orgId: ids.org,
      });
      // Safe to repeat: the sweep finds nothing left.
      await expect(proposals.settlePayment(payment.id)).resolves.toBeNull();
      await expect(proposals.sweepPaid()).resolves.toMatchObject({ booked: 0 });
      expect(await billing.settle(payment.id)).toBeNull();

      const lessons = await tx.tutoringExtraLesson.findMany({
        where: { orgId: ids.org },
        orderBy: { startAt: 'asc' },
      });
      expect(
        lessons.map((lesson) => [lesson.bookedBy, Number(lesson.reservedMinor)]),
      ).toEqual([
        ['tutor', 4500],
        ['tutor', 4500],
      ]);
      const account = await tx.familyBillingAccount.findFirstOrThrow({
        where: { orgId: ids.org, familyId: ids.family },
      });
      expect(await readBalances(tx, account.id)).toMatchObject({ paid_available: 0 });
      expect(await activeClaims(tx, ids)).toBe(0);
      const [state] = (await proposals.familyList(ids.guardianAuth, ids.org, ids.family))
        .proposals;
      expect(state).toMatchObject({ status: 'accepted' });
    }));

  it('keeps to the weekly limit, counting lessons already proposed', () =>
    inRollback(async ({ proposals }, tx, ids) => {
      await allow(tx, ids, true, { weeklyLimit: 2 });
      await propose(proposals, ids, [THURSDAY, FRIDAY]);
      await expect(propose(proposals, ids, [SATURDAY], 'p-2')).rejects.toThrow(
        /Up to 2 extra lessons a week/,
      );
      // The next week is free.
      await expect(
        propose(proposals, ids, [`${YEAR}-01-12T10:00:00.000Z`], 'p-3'),
      ).resolves.toMatchObject({ status: 'awaiting_family' });
    }));

  it('frees the times when the tutor withdraws or the family declines', () =>
    inRollback(async ({ proposals }, tx, ids) => {
      await allow(tx, ids, true);
      const first = await propose(proposals, ids, [THURSDAY]);
      await expect(
        proposals.withdrawByTutor(ids.tutorAuth, ids.org, first.proposalId),
      ).resolves.toMatchObject({ status: 'withdrawn', times: [{ status: 'released' }] });
      expect(await activeClaims(tx, ids)).toBe(0);
      // Freed, so the same time can be proposed again.
      const second = await propose(proposals, ids, [THURSDAY], 'p-2');
      await expect(
        proposals.decline(ids.guardianAuth, ids.org, ids.family, second.proposalId, {
          reason: 'Busy that week',
        }),
      ).resolves.toMatchObject({ status: 'declined', declineReason: 'Busy that week' });
      expect(await activeClaims(tx, ids)).toBe(0);
      expect(await notices(tx, ids)).toEqual([
        'billing.lesson_proposal.declined',
        'billing.lesson_proposal.received',
        'billing.lesson_proposal.received',
        'billing.lesson_proposal.withdrawn',
      ]);
    }));

  it('waits for staff when the academy asks to approve first', () =>
    inRollback(async ({ proposals }, tx, ids) => {
      await allow(tx, ids, true, { staffApproval: true });
      // An owner, who is told a proposal needs approval.
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.staff}::uuid`;
      await tx.$executeRaw`insert into public.profiles (org_id, account_id, kind)
        values (${ids.org}::uuid, ${ids.staff}::uuid, 'staff')`;
      await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
        values (${ids.org}::uuid, ${ids.staff}::uuid, 'owner')`;
      const proposed = await propose(proposals, ids, [THURSDAY]);
      expect(proposed.status).toBe('awaiting_staff');
      // The family doesn't see it yet.
      await expect(
        proposals.familyList(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toEqual({ proposals: [] });
      const staff = await proposals.staffList('staff-auth', ids.org);
      expect(staff).toMatchObject({
        canReview: true,
        proposals: [{ proposalId: proposed.proposalId, familyName: 'Family' }],
      });
      await expect(
        proposals.approve('staff-auth', ids.org, proposed.proposalId),
      ).resolves.toMatchObject({ status: 'awaiting_family' });
      await expect(
        proposals.familyList(ids.guardianAuth, ids.org, ids.family),
      ).resolves.toMatchObject({ proposals: [{ canAnswer: true }] });
      // A staff decline needs a reason for the tutor.
      await expect(
        proposals.staffDecline('staff-auth', ids.org, proposed.proposalId, {}),
      ).rejects.toThrow(/reason/);
      await expect(
        proposals.staffDecline('staff-auth', ids.org, proposed.proposalId, {
          reason: 'Rooms are closed that week',
        }),
      ).resolves.toMatchObject({ status: 'declined' });
      expect(await notices(tx, ids)).toEqual([
        'billing.lesson_proposal.approval_needed',
        'billing.lesson_proposal.declined',
        'billing.lesson_proposal.received',
      ]);
    }));

  it('books pay-after lessons without a payment, unless the academy asks for it upfront', () =>
    inRollback(async ({ proposals }, tx, ids) => {
      await allow(tx, ids, true);
      const later = await propose(proposals, ids, [THURSDAY]);
      await expect(
        proposals.accept(ids.guardianAuth, ids.org, ids.family, later.proposalId, {
          timeIds: [later.times[0]!.timeId],
          returnPath: '/org/billing',
        }),
      ).resolves.toMatchObject({ outcome: 'booked', proposal: { status: 'accepted' } });
      await expect(
        tx.tutoringExtraLesson.findFirstOrThrow({ where: { orgId: ids.org } }),
      ).resolves.toMatchObject({ bookedBy: 'tutor', reservedMinor: BigInt(0) });

      // DEC-03: the academy asks pay-after families to pay when they accept.
      await allow(tx, ids, true, { payAfterUpfront: true });
      gateway.createFamilyCheckoutSession.mockResolvedValue({
        id: 'cs_upfront',
        url: 'https://checkout.stripe.test/cs_upfront',
      });
      const upfront = await propose(proposals, ids, [FRIDAY], 'p-2');
      const listed = (
        await proposals.familyList(ids.guardianAuth, ids.org, ids.family)
      ).proposals.find((row) => row.proposalId === upfront.proposalId);
      expect(listed).toMatchObject({ paysOnAcceptance: true });
      await expect(
        proposals.accept(ids.guardianAuth, ids.org, ids.family, upfront.proposalId, {
          timeIds: [upfront.times[0]!.timeId],
          returnPath: '/org/billing',
        }),
      ).resolves.toMatchObject({ outcome: 'payment_required', amountMinor: 4500 });
    }, 'pay_after'));
});
