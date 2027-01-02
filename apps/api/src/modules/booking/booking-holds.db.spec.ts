/**
 * Booking holds against a real Postgres with the Supabase migrations applied.
 * Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest booking-holds.db
 *
 * Holds commit for real, so the fixture organization is deleted afterwards.
 * With SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY also pointing at the same local
 * stack, confirmation provisions a real classroom through the Supabase API;
 * without them the Supabase reads are stubbed and the classroom test is skipped.
 */
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { SchedulesService } from '@iconicedu/api/modules/schedules/schedules.service';
import { recordVerifiedBookingPayment } from '@iconicedu/api/modules/payments/verified-booking-payment';
import { readQuotedLessonBillingOutcome } from '@iconicedu/api/modules/billing/lesson-billing-outcome.reader';
import {
  ensureBillingAccount,
  postLedgerOperation,
} from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { LessonChargesService } from '@iconicedu/api/modules/billing/lesson-charges.service';
import { ActivityWorkerService } from '@iconicedu/api/modules/activity-worker/activity-worker.service';
import { NotificationService } from '@iconicedu/api/modules/events/notification.service';
import { EventPipelineService } from '@iconicedu/api/modules/events/event-pipeline.service';
import { BookingFunnel } from './booking-funnel';
import { LessonChangesService } from './lesson-changes.service';
import { BookingConflictGuard, proposedSchedule } from './booking-conflict-guard';
import {
  attachBookingCheckoutSession,
  prepareBookingCheckout,
} from './booking-checkout.repository';
import { settleVerifiedCheckout } from './booking-checkout-settlement';
import { BookingHoldsService } from './booking-holds.service';
import { BookingSlotsService } from './booking-slots.service';
import { BillingAdjustmentsService } from '@iconicedu/api/modules/billing/billing-adjustments.service';
import { ClassroomMemberSyncService } from './classroom-member-sync.service';
import { ClassroomProvisioningService } from './classroom-provisioning.service';
import { billingAudit } from '../../../test/billing-audit';

jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  evaluateApiBooleanFlag: jest.fn().mockResolvedValue(true),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return jest.requireActual('@iconicedu/api/lib/supabase/service');
  }
  // The fixture tutor and learners have no existing schedules.
  const empty = Promise.resolve({ data: [], error: null });
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'select', 'eq', 'in', 'is', 'order'])
    chain[method] = () => chain;
  chain.returns = () => empty;
  chain.then = (resolve: (value: unknown) => unknown) => empty.then(resolve);
  return { createSupabaseServiceClient: () => chain };
});

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));
const { requireBillingStaff } = jest.requireMock(
  '@iconicedu/api/modules/billing/require-billing-staff',
) as { requireBillingStaff: jest.Mock };

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;
const withSupabase =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? it : it.skip;
const ALL_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

// Some tests create a real classroom, which can take several seconds.
jest.setTimeout(60_000);

describeDb('booking holds (database)', () => {
  let prisma: PrismaClient;
  let slots: BookingSlotsService;
  let holds: BookingHoldsService;
  let guard: BookingConflictGuard;
  const ids = {
    org: randomUUID(),
    subject: randomUUID(),
    staffUser: randomUUID(),
    staff: randomUUID(),
    tutorUser: randomUUID(),
    tutorAccount: randomUUID(),
    tutor: randomUUID(),
    families: [randomUUID(), randomUUID()],
    guardianUsers: [randomUUID(), randomUUID()],
    guardians: [randomUUID(), randomUUID()],
    guardianProfiles: [randomUUID(), randomUUID()],
    // A second guardian of family 0's learner, with no sign-in of their own.
    coGuardian: randomUUID(),
    coGuardianProfile: randomUUID(),
    childAccounts: [randomUUID(), randomUUID()],
    learners: [randomUUID(), randomUUID()],
    // Family 1's learner signs in to the app with their own account.
    learnerUser: randomUUID(),
  };
  const authUsers = [ids.staffUser, ids.tutorUser, ...ids.guardianUsers, ids.learnerUser];

  function nextMonday() {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7 || 7));
    return date.toISOString().slice(0, 10);
  }

  async function slotFor(index: 0 | 1) {
    const result = await slots.search(ids.guardianUsers[index]!, ids.org, {
      learnerProfileId: ids.learners[index]!,
      subjectId: ids.subject,
      weekStart: nextMonday(),
      displayTimezone: 'UTC',
    });
    if (result.status !== 'ready') throw new Error(`Search returned ${result.status}`);
    return result.slots;
  }

  function holdInput(
    index: 0 | 1,
    slot: Awaited<ReturnType<typeof slotFor>>[number],
    key = randomUUID(),
  ) {
    return {
      operationKey: `spec-${key}`,
      learnerProfileId: ids.learners[index]!,
      subjectId: ids.subject,
      tutorProfileId: slot.tutor.profileId,
      firstLessonAt: slot.lessons[0]!.startAt,
      recurrenceWeekday: slot.recurrenceWeekday,
      recurrenceLocalTime: slot.recurrenceLocalTime,
      recurrenceTimezone: slot.recurrenceTimezone,
      quoteVersion: slot.quoteVersion,
    };
  }

  /** Ledger balances of the family that owns a hold. */
  async function balancesOf(holdId: string) {
    const hold = await prisma.bookingHold.findUniqueOrThrow({ where: { id: holdId } });
    const rows = await prisma.$queryRaw<Array<{ bucket: string; amount: bigint }>>`
      select line.bucket, sum(line.amount)::bigint as amount
        from public.billing_ledger_lines line
        join public.family_billing_accounts account on account.id = line.billing_account_id
       where account.org_id = ${ids.org}::uuid and account.family_id = ${hold.billingFamilyId}::uuid
       group by line.bucket
    `;
    return Object.fromEntries(rows.map((row) => [row.bucket, Number(row.amount)]));
  }

  beforeAll(async () => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    slots = new BookingSlotsService(prisma as unknown as PrismaService);
    const prismaService = prisma as unknown as PrismaService;
    guard = new BookingConflictGuard(prismaService);
    holds = new BookingHoldsService(
      prismaService,
      new ClassroomProvisioningService(
        prismaService,
        new SchedulesService(undefined, guard),
      ),
    );
    const { org, subject, staff, tutor, tutorAccount } = ids;

    for (const user of authUsers)
      await prisma.$executeRaw`insert into auth.users (id) values (${user}::uuid)`;
    await prisma.$executeRaw`insert into public.orgs (id, name, slug) values (${org}::uuid, 'Booking spec', ${'booking-spec-' + org})`;
    // The family moves and cancels its own lesson below (ADR-042 §5).
    await prisma.$executeRaw`insert into public.org_add_ons (org_id, add_on, enabled)
      values (${org}::uuid, 'lesson_self_service', true)`;
    await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status) values
      (${staff}::uuid, ${org}::uuid, ${ids.staffUser}::uuid, 'active'),
      (${tutorAccount}::uuid, ${org}::uuid, ${ids.tutorUser}::uuid, 'active')`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name, timezone)
      values (${tutor}::uuid, ${org}::uuid, ${tutorAccount}::uuid, 'educator', 'Tutor Spec', 'UTC')`;
    await prisma.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${tutor}::uuid, ${org}::uuid)`;
    await prisma.$executeRaw`insert into public.educator_profile_subjects (org_id, profile_id, subject) values (${org}::uuid, ${tutor}::uuid, 'Algebra')`;
    await prisma.$executeRaw`insert into public.educator_profile_grade_levels (org_id, profile_id, grade_id) values (${org}::uuid, ${tutor}::uuid, 'grade-6')`;
    const availability = JSON.stringify(
      Object.fromEntries(
        ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => [day, ALL_HOURS]),
      ),
    );
    await prisma.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
      values (${org}::uuid, ${tutor}::uuid, array['one-one'], ${availability}::jsonb)`;
    await prisma.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${subject}::uuid, ${org}::uuid, 'Algebra', 'algebra')`;

    for (const index of [0, 1] as const) {
      const [family, guardian, child, learner] = [
        ids.families[index]!,
        ids.guardians[index]!,
        ids.childAccounts[index]!,
        ids.learners[index]!,
      ];
      await prisma.$executeRaw`insert into public.families (id, org_id, display_name) values (${family}::uuid, ${org}::uuid, 'Family')`;
      const childUser = index === 1 ? ids.learnerUser : null;
      await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status) values
        (${guardian}::uuid, ${org}::uuid, ${ids.guardianUsers[index]!}::uuid, 'active'),
        (${child}::uuid, ${org}::uuid, ${childUser}::uuid, 'active')`;
      await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values (${learner}::uuid, ${org}::uuid, ${child}::uuid, 'child')`;
      await prisma.$executeRaw`insert into public.child_profiles (profile_id, org_id) values (${learner}::uuid, ${org}::uuid)`;
      await prisma.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id) values (${org}::uuid, ${learner}::uuid, 'grade-6')`;
      await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
        values (${ids.guardianProfiles[index]!}::uuid, ${org}::uuid, ${guardian}::uuid, 'guardian', 'Guardian')`;
      await prisma.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
        values (${org}::uuid, ${family}::uuid, ${guardian}::uuid, ${child}::uuid, 'guardian')`;
    }
    await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status)
      values (${ids.coGuardian}::uuid, ${org}::uuid, null, 'active')`;
    await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
      values (${ids.coGuardianProfile}::uuid, ${org}::uuid, ${ids.coGuardian}::uuid, 'guardian', 'Co-guardian')`;
    await prisma.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${org}::uuid, ${ids.families[0]!}::uuid, ${ids.coGuardian}::uuid, ${ids.childAccounts[0]!}::uuid, 'guardian')`;

    await prisma.orgBillingSetting.create({
      data: {
        orgId: org,
        effectiveFrom: new Date('2026-01-01'),
        currency: 'USD',
        billingTimezone: 'UTC',
        createdByAccountId: staff,
      },
    });
    await prisma.tutoringClassOffering.create({
      data: {
        orgId: org,
        subjectId: subject,
        effectiveFrom: new Date('2026-01-01'),
        durationMinutes: 60,
        baseMinutes: 60,
        bookingHorizonWeeks: 4,
        newClassNoticeDays: 0,
        defaultPaymentOption: 'pay_after',
        allowedFirstPurchases: ['first_lesson'],
        defaultFirstPurchase: 'first_lesson',
        createdByAccountId: staff,
      },
    });
    // Booked classrooms meet on the academy's default provider (Settings → Classrooms).
    await prisma.orgClassroomDefaults.create({
      data: { orgId: org, meetingProvider: 'zoom' },
    });
    await prisma.tutoringPricingSetting.createMany({
      data: [
        {
          orgId: org,
          kind: 'subject_rate',
          subjectId: subject,
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01'),
          amount: 4000,
          createdAt: new Date('2026-01-01'),
        },
        {
          orgId: org,
          kind: 'organization_margin',
          marginUnit: 'fixed',
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01'),
          amount: 500,
          createdAt: new Date('2026-01-01'),
        },
      ],
    });
  });

  afterAll(async () => {
    const org = ids.org;
    try {
      // Billing history is append-only; this disposable fixture removes its own rows
      // with triggers off (local superuser only).
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        await tx.$executeRaw`delete from public.tutoring_introductory_offer_redemptions where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.booking_checkout_attempts where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.billing_credit_allocations where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.billing_ledger_lines where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.billing_ledger_postings where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.billing_documents where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.family_billing_accounts where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.lesson_charges where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.lesson_billing_states where org_id = ${org}::uuid`;
        await tx.$executeRaw`delete from public.tutoring_lesson_changes where org_id = ${org}::uuid`;
      });
      await prisma.$executeRaw`delete from public.tutoring_enrollments where org_id = ${org}::uuid`;
      // Classrooms provisioned from confirmed bookings, child rows first. Classes are
      // normally soft-deleted only; this disposable fixture opts out for its own rows.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`select set_config('app.allow_class_hard_delete', 'on', true)`;
        for (const table of [
          'reminder_jobs',
          'class_schedule_recurrence_exceptions',
          'class_schedule_recurrence_overrides',
          'class_schedule_recurrence',
          'class_schedule_participants',
          'class_schedules',
          'channel_read_state',
          'channel_capabilities',
          'channel_members',
          'learning_space_channels',
          'learning_space_participants',
          'channels',
          'learning_spaces',
        ]) {
          await tx.$executeRawUnsafe(
            `delete from public.${table} where org_id = $1::uuid`,
            org,
          );
        }
      });
      await prisma.$executeRaw`delete from public.booking_occurrence_claims where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.booking_holds where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutor_booking_codes where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutor_booking_code_attempts where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutor_option_rules where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutoring_class_offerings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.org_billing_settings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.tutoring_pricing_settings where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.push_tokens where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.activity_feed_items where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.activity_events where org_id = ${org}::uuid`;
      // These tables write history rows on delete, so remove them before their history.
      await prisma.$executeRaw`delete from public.family_links where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.child_profile_grade_level where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.child_profiles where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.profiles where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.accounts where org_id = ${org}::uuid`;
      await prisma.$executeRaw`delete from public.orgs where id = ${org}::uuid`;
      await prisma.$executeRaw`delete from auth.users where id = any(${authUsers}::uuid[])`;
    } finally {
      await prisma.$disconnect();
    }
  });

  it('prices each weekly slot with the server quote', async () => {
    const [slot] = await slotFor(0);
    expect(slot).toMatchObject({
      currency: 'USD',
      paymentOption: 'pay_after',
      firstLessonPriceMinor: 4500,
    });
    expect(slot!.lessons.length).toBeGreaterThanOrEqual(4);
  });

  it('lets only one of two racing families hold the same slot', async () => {
    const [slotA] = await slotFor(0);
    const slotB = (await slotFor(1)).find(
      (slot) => slot.lessons[0]!.startAt === slotA!.lessons[0]!.startAt,
    )!;
    const results = await Promise.allSettled([
      holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slotA!)),
      holds.create(ids.guardianUsers[1]!, ids.org, holdInput(1, slotB)),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ConflictException);
    expect(['slot_taken', 'slot_unavailable']).toContain(
      (rejected.reason.getResponse() as { code: string }).code,
    );
    expect(
      (await slotFor(1)).some(
        (slot) => slot.lessons[0]!.startAt === slotA!.lessons[0]!.startAt,
      ),
    ).toBe(false);
  });

  it('returns a fresh quote instead of holding a stale one', async () => {
    const [slot] = await slotFor(1);
    const error = await holds
      .create(ids.guardianUsers[1]!, ids.org, {
        ...holdInput(1, slot!),
        quoteVersion: '0'.repeat(64),
      })
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'stale_quote',
      quoteVersion: slot!.quoteVersion,
    });
  });

  it('quotes and holds with the tutor subject terms instead of academy defaults', async () => {
    const terms = await prisma.tutorBookingTerm.create({
      data: {
        orgId: ids.org,
        tutorProfileId: ids.tutor,
        subjectId: ids.subject,
        effectiveFrom: new Date('2026-12-01'),
        paymentOption: 'lesson_credit',
        createdByAccountId: ids.staff,
      },
    });
    try {
      const [slot] = await slotFor(1);
      expect(slot).toMatchObject({ paymentOption: 'lesson_credit' });
      const hold = await holds.create(
        ids.guardianUsers[1]!,
        ids.org,
        holdInput(1, slot!),
      );
      expect(hold).toMatchObject({ paymentOption: 'lesson_credit', status: 'held' });
      await holds.release(ids.guardianUsers[1]!, ids.org, hold.holdId);
    } finally {
      await prisma.tutorBookingTerm.delete({ where: { id: terms.id } });
    }
  });

  it('books under the tutor’s approved cancellation terms and shows them (ADR-020)', async () => {
    const terms = await prisma.tutorCancellationTerm.create({
      data: {
        orgId: ids.org,
        tutorProfileId: ids.tutor,
        lateCancelAllowancePerMonth: 2,
        lateMovesCount: true,
        submittedByAccountId: ids.staff,
      },
    });
    try {
      let [slot] = await slotFor(1);
      const before = await holds.create(
        ids.guardianUsers[1]!,
        ids.org,
        holdInput(1, slot!),
      );
      // Waiting for the academy: not in force.
      expect(before.payAfterTerms).not.toHaveProperty('lateMovesCount');
      await holds.release(ids.guardianUsers[1]!, ids.org, before.holdId);
      await prisma.tutorCancellationTerm.update({
        where: { id: terms.id },
        data: {
          status: 'approved',
          decidedAt: new Date(),
          decidedByAccountId: ids.staff,
          decisionReason: 'Fair',
        },
      });
      [slot] = await slotFor(1);
      const after = await holds.create(
        ids.guardianUsers[1]!,
        ids.org,
        holdInput(1, slot!),
      );
      expect(after.payAfterTerms).toMatchObject({
        lateCancelAllowancePerMonth: 2,
        lateMovesCount: true,
      });
      expect(after.payAfterTerms!.version).not.toBe(before.payAfterTerms!.version);
      await holds.release(ids.guardianUsers[1]!, ids.org, after.holdId);
    } finally {
      await prisma.tutorCancellationTerm.delete({ where: { id: terms.id } });
    }
  });

  it('does not hold a slot for a first purchase that cannot be quoted', async () => {
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set default_payment_option = 'lesson_credit',
             allowed_first_purchases = array['first_lesson', 'lesson_count'],
             first_purchase_lesson_count = 52
       where org_id = ${ids.org}::uuid
    `;
    try {
      const [slot] = await slotFor(0);
      const input = holdInput(0, slot!);
      const error = await holds
        .create(ids.guardianUsers[0]!, ids.org, {
          ...input,
          firstPurchase: 'lesson_count',
        })
        .catch((caught) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({
        code: 'first_purchase_unavailable',
        firstPurchaseOptions: [{ option: 'first_lesson' }],
      });
      expect(
        await prisma.bookingHold.findUnique({
          where: {
            orgId_operationKey: { orgId: ids.org, operationKey: input.operationKey },
          },
        }),
      ).toBeNull();
      const hold = await holds.create(ids.guardianUsers[0]!, ids.org, {
        ...input,
        firstPurchase: 'first_lesson',
      });
      const checkout = {
        orgId: ids.org,
        holdId: hold.holdId,
        authUserId: ids.guardianUsers[0]!,
        quoteVersion: hold.quoteVersion,
        stripeAccountId: 'acct_booking_fixture',
      };
      try {
        await expect(
          prepareBookingCheckout(prisma, { ...checkout, quoteVersion: '0'.repeat(64) }),
        ).rejects.toBeInstanceOf(ConflictException);
        const [first, replay] = await Promise.all([
          prepareBookingCheckout(prisma, checkout),
          prepareBookingCheckout(prisma, checkout),
        ]);
        expect(first).toEqual(replay);
        const link = {
          ...checkout,
          attemptId: first.id,
          stripeSessionId: 'cs_booking_fixture',
        };
        await attachBookingCheckoutSession(prisma, link);
        await expect(prepareBookingCheckout(prisma, checkout)).resolves.toEqual({
          id: first.id,
          stripeSessionId: link.stripeSessionId,
        });
        await expect(
          attachBookingCheckoutSession(prisma, { ...link, stripeSessionId: 'cs_other' }),
        ).rejects.toBeInstanceOf(ConflictException);
        await holds.release(ids.guardianUsers[0]!, ids.org, hold.holdId);
        const payment = {
          attemptId: first.id,
          sessionId: link.stripeSessionId,
          paymentIntentId: 'pi_booking_fixture',
          amountMinor: hold.firstPurchaseOptions.find(
            (option) => option.option === 'first_lesson',
          )!.chargeTodayMinor,
          currency: hold.currency,
        };
        await expect(
          recordVerifiedBookingPayment(prisma, 'acct_other', payment),
        ).rejects.toThrow('does not match');
        await expect(
          recordVerifiedBookingPayment(prisma, checkout.stripeAccountId, {
            ...payment,
            amountMinor: payment.amountMinor + 1,
          }),
        ).rejects.toThrow('does not match');
        await recordVerifiedBookingPayment(prisma, checkout.stripeAccountId, payment);
        const verified = await prisma.bookingCheckoutAttempt.findUniqueOrThrow({
          where: { id: first.id },
        });
        await recordVerifiedBookingPayment(prisma, checkout.stripeAccountId, payment);
        expect(
          await prisma.bookingCheckoutAttempt.findUnique({ where: { id: first.id } }),
        ).toMatchObject({
          stripePaymentIntentId: payment.paymentIntentId,
          paymentVerifiedAt: verified.paymentVerifiedAt,
        });
        expect(verified.paymentVerifiedAt).toBeInstanceOf(Date);

        // The hold was released before the money arrived: keep it as credit.
        const settled = await settleVerifiedCheckout(prisma, first.id);
        expect(settled).toMatchObject({ outcome: 'credit_only', alreadySettled: false });
        await expect(settleVerifiedCheckout(prisma, first.id)).resolves.toMatchObject({
          outcome: 'credit_only',
          alreadySettled: true,
        });
        const balances = await balancesOf(hold.holdId);
        expect(balances.paid_available).toBe(payment.amountMinor);
        expect(balances.paid_reserved ?? 0).toBe(0);
        // TASK-006: the family is offered another time for the same learner and subject.
        await expect(
          holds.get(ids.guardianUsers[0]!, ids.org, hold.holdId),
        ).resolves.toMatchObject({
          status: 'released',
          replacementBooking: {
            learnerProfileId: input.learnerProfileId,
            subjectId: input.subjectId,
          },
        });
      } finally {
        await prisma.$executeRaw`delete from public.booking_checkout_attempts where hold_id = ${hold.holdId}::uuid`;
        await holds.release(ids.guardianUsers[0]!, ids.org, hold.holdId);
      }
    } finally {
      await prisma.$executeRaw`
        update public.tutoring_class_offerings
           set default_payment_option = 'pay_after',
               allowed_first_purchases = array['first_lesson'],
               first_purchase_lesson_count = null
         where org_id = ${ids.org}::uuid
      `;
    }
  });

  it('settles a paid lesson-credit checkout into a booking with its lessons reserved, once', async () => {
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set default_payment_option = 'lesson_credit',
             allowed_first_purchases = array['first_lesson'],
             first_purchase_lesson_count = null
       where org_id = ${ids.org}::uuid
    `;
    try {
      const [slot] = await slotFor(1);
      const hold = await holds.create(ids.guardianUsers[1]!, ids.org, {
        ...holdInput(1, slot!),
        firstPurchase: 'first_lesson',
      });
      const option = hold.firstPurchaseOptions.find((o) => o.option === 'first_lesson')!;
      const checkout = {
        orgId: ids.org,
        holdId: hold.holdId,
        authUserId: ids.guardianUsers[1]!,
        quoteVersion: hold.quoteVersion,
        stripeAccountId: 'acct_booking_fixture',
      };
      const attempt = await prepareBookingCheckout(prisma, checkout);
      await attachBookingCheckoutSession(prisma, {
        ...checkout,
        attemptId: attempt.id,
        stripeSessionId: `cs_${attempt.id}`,
      });
      // Not paid yet: nothing to settle.
      await expect(settleVerifiedCheckout(prisma, attempt.id)).resolves.toBeNull();
      await recordVerifiedBookingPayment(prisma, checkout.stripeAccountId, {
        attemptId: attempt.id,
        sessionId: `cs_${attempt.id}`,
        paymentIntentId: `pi_${attempt.id}`,
        amountMinor: option.chargeTodayMinor,
        currency: hold.currency,
      });

      const [first, second] = await Promise.all([
        settleVerifiedCheckout(prisma, attempt.id),
        settleVerifiedCheckout(prisma, attempt.id),
      ]);
      expect([first?.alreadySettled, second?.alreadySettled].sort()).toEqual([
        false,
        true,
      ]);
      expect(first).toMatchObject({ outcome: 'confirmed', unreservedLessonCount: 0 });
      const enrollmentId = first!.outcome === 'confirmed' ? first!.enrollmentId : '';

      expect(
        await prisma.tutoringEnrollment.findUniqueOrThrow({
          where: { id: enrollmentId },
        }),
      ).toMatchObject({
        paymentOption: 'lesson_credit',
        confirmedByKind: 'stripe',
        confirmationMethod: 'credit_payment',
        payingGuardianAccountId: ids.guardians[1],
      });
      expect(
        (await prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.holdId } }))
          .status,
      ).toBe('confirmed');
      const covered = option.coveredLessonStarts ?? [];
      const coveredMinor = hold.lessons
        .filter((lesson) => covered.includes(lesson.startAt))
        .reduce((sum, lesson) => sum + lesson.priceMinor, 0);
      expect(covered.length).toBeGreaterThan(0);
      expect(await balancesOf(hold.holdId)).toMatchObject({
        paid_reserved: coveredMinor,
        paid_available: option.chargeTodayMinor - coveredMinor,
      });
      const audit = await billingAudit(prisma).findMany({
        where: { orgId: ids.org, targetId: attempt.id },
      });
      expect(audit.map((row) => row.action)).toEqual(['booking_checkout_settled']);
    } finally {
      await prisma.$executeRaw`
        update public.tutoring_class_offerings
           set default_payment_option = 'pay_after',
               allowed_first_purchases = array['first_lesson'],
               first_purchase_lesson_count = null
         where org_id = ${ids.org}::uuid
      `;
    }
  });

  it('confirms with credit on hand when it covers the first purchase, without a checkout', async () => {
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set default_payment_option = 'lesson_credit',
             allowed_first_purchases = array['first_lesson'],
             first_purchase_lesson_count = null
       where org_id = ${ids.org}::uuid
    `;
    try {
      await prisma.$transaction(async (tx) => {
        const account = await ensureBillingAccount(tx, {
          orgId: ids.org,
          familyId: ids.families[1]!,
          currency: 'USD',
        });
        await postLedgerOperation(tx, {
          orgId: ids.org,
          billingAccountId: account.id,
          operationKey: `credit-on-hand:${account.id}`,
          operation: { type: 'purchase', amountMinor: 1_000_000 },
          actor: { kind: 'stripe', id: null },
        });
      });
      const [slot] = await slotFor(1);
      const hold = await holds.create(ids.guardianUsers[1]!, ids.org, {
        ...holdInput(1, slot!),
        firstPurchase: 'first_lesson',
      });
      const option = hold.firstPurchaseOptions.find((o) => o.option === 'first_lesson')!;
      expect(option.chargeTodayMinor).toBe(0);
      // Checkout refuses a zero charge; credit confirms it instead.
      await expect(
        prepareBookingCheckout(prisma, {
          orgId: ids.org,
          holdId: hold.holdId,
          authUserId: ids.guardianUsers[1]!,
          quoteVersion: hold.quoteVersion,
          stripeAccountId: 'acct_booking_fixture',
        }),
      ).rejects.toThrow(ConflictException);
      // The spec commits data, so earlier tests may have reserved this family's credit.
      const before = await balancesOf(hold.holdId);

      const [first, again] = [
        await holds.confirmWithCredit(ids.guardianUsers[1]!, ids.org, hold.holdId),
        await holds.confirmWithCredit(ids.guardianUsers[1]!, ids.org, hold.holdId),
      ];
      expect(first.status).toBe('confirmed');
      expect(again.enrollmentId).toBe(first.enrollmentId);
      expect(
        await prisma.tutoringEnrollment.findUniqueOrThrow({
          where: { id: first.enrollmentId! },
        }),
      ).toMatchObject({
        confirmedByKind: 'guardian',
        confirmationMethod: 'credit_on_hand',
        payingGuardianAccountId: ids.guardians[1],
      });
      const coveredMinor = hold.lessons
        .filter((lesson) => option.coveredLessonStarts!.includes(lesson.startAt))
        .reduce((sum, lesson) => sum + lesson.priceMinor, 0);
      expect(await balancesOf(hold.holdId)).toMatchObject({
        paid_reserved: (before.paid_reserved ?? 0) + coveredMinor,
        paid_available: (before.paid_available ?? 0) - coveredMinor,
      });
      await expect(
        billingAudit(prisma).count({
          where: { orgId: ids.org, action: 'booking_confirmed_with_credit' },
        }),
      ).resolves.toBe(1);
    } finally {
      await prisma.$executeRaw`
        update public.tutoring_class_offerings
           set default_payment_option = 'pay_after',
               allowed_first_purchases = array['first_lesson'],
               first_purchase_lesson_count = null
         where org_id = ${ids.org}::uuid
      `;
    }
  });

  it('records the tutor’s own link on the hold and the booking (ADR-032)', async () => {
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set default_payment_option = 'lesson_credit',
             allowed_first_purchases = array['first_lesson'],
             first_purchase_lesson_count = null
       where org_id = ${ids.org}::uuid
    `;
    const code = `L${randomUUID().replace(/-/g, '').slice(0, 11).toUpperCase()}`;
    try {
      await prisma.$executeRaw`insert into public.tutor_option_rules
          (org_id, option, scope, enabled, created_by_account_id)
        values (${ids.org}::uuid, 'invite_families', 'organization', true, ${ids.staff}::uuid)`;
      const link = await prisma.tutorBookingCode.create({
        data: {
          orgId: ids.org,
          tutorProfileId: ids.tutor,
          code,
          issuedBy: 'tutor',
          createdByAccountId: ids.tutorAccount,
        },
      });
      await prisma.$transaction(async (tx) => {
        const account = await ensureBillingAccount(tx, {
          orgId: ids.org,
          familyId: ids.families[1]!,
          currency: 'USD',
        });
        await postLedgerOperation(tx, {
          orgId: ids.org,
          billingAccountId: account.id,
          operationKey: `credit-for-link:${account.id}`,
          operation: { type: 'purchase', amountMinor: 1_000_000 },
          actor: { kind: 'stripe', id: null },
        });
      });
      const [slot] = await slotFor(1);
      const hold = await holds.create(ids.guardianUsers[1]!, ids.org, {
        ...holdInput(1, slot!),
        firstPurchase: 'first_lesson',
        tutorCode: code,
      });
      expect(
        (await prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.holdId } }))
          .tutorCodeId,
      ).toBe(link.id);
      const confirmed = await holds.confirmWithCredit(
        ids.guardianUsers[1]!,
        ids.org,
        hold.holdId,
      );
      expect(
        await prisma.tutoringEnrollment.findUniqueOrThrow({
          where: { id: confirmed.enrollmentId! },
        }),
      ).toMatchObject({ tutorCodeId: link.id });

      // Once the academy turns invitations off, the link names no tutor and records nothing.
      await prisma.$executeRaw`insert into public.tutor_option_rules
          (org_id, option, scope, enabled, created_by_account_id)
        values (${ids.org}::uuid, 'invite_families', 'organization', false, ${ids.staff}::uuid)`;
      await expect(
        slots.lookupTutorCode(ids.guardianUsers[0]!, ids.org, {
          learnerProfileId: ids.learners[0]!,
          code,
        }),
      ).rejects.toThrow('That tutor code is not valid');
    } finally {
      await prisma.$executeRaw`
        update public.tutoring_class_offerings
           set default_payment_option = 'pay_after'
         where org_id = ${ids.org}::uuid
      `;
    }
  });

  it('confirms a pay-after booking once, with nothing charged, however often it is accepted', async () => {
    const [slot] = await slotFor(1);
    const key = randomUUID();
    const hold = await holds.create(
      ids.guardianUsers[1]!,
      ids.org,
      holdInput(1, slot!, key),
    );
    expect(
      await holds.create(ids.guardianUsers[1]!, ids.org, holdInput(1, slot!, key)),
    ).toMatchObject({ holdId: hold.holdId });
    expect(hold.payAfterEstimate?.firstBillEstimateMinor).toBeGreaterThan(0);

    const termsVersion = hold.payAfterTerms!.version;
    const wrongTerms = await holds
      .acceptPayAfter(ids.guardianUsers[1]!, ids.org, hold.holdId, {
        termsVersion: 'any-string',
      })
      .catch((caught) => caught);
    expect(wrongTerms).toBeInstanceOf(ConflictException);
    expect(wrongTerms.getResponse()).toMatchObject({
      code: 'terms_changed',
      payAfterTerms: { version: termsVersion },
    });

    const first = await holds.acceptPayAfter(
      ids.guardianUsers[1]!,
      ids.org,
      hold.holdId,
      { termsVersion },
    );
    const second = await holds.acceptPayAfter(
      ids.guardianUsers[1]!,
      ids.org,
      hold.holdId,
      { termsVersion },
    );
    expect(first.status).toBe('confirmed');
    expect(second.enrollmentId).toBe(first.enrollmentId);
    expect(
      await prisma.tutoringEnrollment.count({
        where: { orgId: ids.org, holdId: hold.holdId },
      }),
    ).toBe(1);
    // Nothing is charged: no ledger posting refers to this booking.
    expect(
      await prisma.billingLedgerPosting.count({
        where: { orgId: ids.org, enrollmentId: first.enrollmentId! },
      }),
    ).toBe(0);
  });

  it('refuses a staff schedule over a held time, sharing the hold writer’s rule', async () => {
    const [slot] = await slotFor(0);
    const hold = await holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slot!));
    const overlapping = proposedSchedule({
      id: 'staff-schedule',
      orgId: ids.org,
      startAt: slot!.lessons[1]!.startAt,
      endAt: slot!.lessons[1]!.endAt,
      timezone: 'UTC',
    });
    const write = jest.fn().mockResolvedValue('written');

    const error = await guard
      .runScheduleWrite({
        orgId: ids.org,
        profileIds: [ids.tutor],
        proposed: [overlapping],
        write,
      })
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'booking_conflict' });
    expect(write).not.toHaveBeenCalled();

    // The classroom a booking becomes may take over that booking's own claims.
    await expect(
      guard.runScheduleWrite({
        orgId: ids.org,
        profileIds: [ids.tutor],
        proposed: [overlapping],
        ignoreHoldIds: [hold.holdId],
        write,
      }),
    ).resolves.toBe('written');
    await holds.release(ids.guardianUsers[0]!, ids.org, hold.holdId);
  });

  withSupabase(
    'turns a confirmed booking into a classroom that takes over the held time',
    async () => {
      const [slot] = await slotFor(0);
      const hold = await holds.create(
        ids.guardianUsers[0]!,
        ids.org,
        holdInput(0, slot!),
      );
      const confirmed = await holds.acceptPayAfter(
        ids.guardianUsers[0]!,
        ids.org,
        hold.holdId,
        { termsVersion: hold.payAfterTerms!.version },
      );
      expect(confirmed.classroom).toMatchObject({ status: 'ready' });
      const classroomId = confirmed.classroom!.classroomId!;

      const [space] = await prisma.$queryRaw<
        Array<{ kind: string; members: string[]; provider: string }>
      >`
        select space.kind::text as kind,
               array(select participant.profile_id::text from public.learning_space_participants participant
                      where participant.learning_space_id = space.id order by 1) as members,
               channel.live_session_config->>'provider' as provider
          from public.learning_spaces space
          join public.channels channel on channel.primary_entity_id = space.id
         where space.id = ${classroomId}::uuid`;
      // Tutor, learner and both of the learner's guardians in the paying family.
      expect(space).toEqual({
        kind: 'one_on_one',
        members: [
          ids.tutor,
          ids.learners[0]!,
          ids.guardianProfiles[0]!,
          ids.coGuardianProfile,
        ].sort(),
        provider: 'zoom',
      });
      const schedules = await prisma.$queryRaw<
        Array<{ id: string; startAt: Date; byday: string[] | null }>
      >`
        select schedule.id, schedule.start_at as "startAt", recurrence.byday::text[] as byday
          from public.class_schedules schedule
          left join public.class_schedule_recurrence recurrence
            on recurrence.schedule_id = schedule.id and recurrence.deleted_at is null
         where schedule.source_learning_space_id = ${classroomId}::uuid
           and schedule.deleted_at is null`;
      expect(schedules).toHaveLength(1);
      expect(schedules[0]!.startAt.toISOString()).toBe(slot!.lessons[0]!.startAt);
      expect(schedules[0]!.byday).toEqual([slot!.weekday]);
      const scope = {
        orgId: ids.org,
        learnerProfileId: ids.learners[0]!,
        scheduleId: schedules[0]!.id,
        occurrenceKey: schedules[0]!.startAt,
      };
      const resolvedAt = new Date(slot!.lessons[0]!.endAt);
      const afterUndo = new Date(resolvedAt.getTime() + 60_001);
      const completion = await prisma.classSessionCompletion.create({
        data: {
          orgId: scope.orgId,
          scheduleId: scope.scheduleId,
          occurrenceKey: scope.occurrenceKey,
          profileId: ids.tutor,
          role: 'educator',
          status: 'confirmed',
          sessionEndAt: resolvedAt,
          expiresAt: new Date(resolvedAt.getTime() + 3 * 86_400_000),
          confirmedAt: resolvedAt,
          resolvedAt,
        },
      });
      try {
        expect(
          await readQuotedLessonBillingOutcome(prisma, scope, afterUndo),
        ).toMatchObject({
          enrollmentId: confirmed.enrollmentId,
          outcome: { status: 'billable', chargeMinutes: slot!.durationMinutes },
        });
        expect(
          await readQuotedLessonBillingOutcome(
            prisma,
            { ...scope, learnerProfileId: ids.learners[1]! },
            afterUndo,
          ),
        ).toBeNull();
      } finally {
        await prisma.classSessionCompletion.delete({ where: { id: completion.id } });
      }
      expect(
        await prisma.$queryRaw`
          select count(*)::int as active from public.booking_occurrence_claims
           where hold_id = ${hold.holdId}::uuid and active`,
      ).toEqual([{ active: 0 }]);

      // The classroom's schedule now keeps the time from being offered again.
      expect(
        (await slotFor(1)).some(
          (other) => other.lessons[0]!.startAt === slot!.lessons[0]!.startAt,
        ),
      ).toBe(false);

      // TASK-039: the classroom-ready event committed with the provisioned state,
      // instead of an inline announcement that could be lost.
      const [ready] = await prisma.$queryRaw<
        Array<{ payload: Record<string, unknown>; jobs: number }>
      >`
        select outbox.payload,
               (select count(*)::int from public.event_pipeline_jobs job
                 where job.outbox_id = outbox.id and job.job_kind = 'activity.generate') as jobs
          from public.event_outbox outbox
         where outbox.org_id = ${ids.org}::uuid
           and outbox.dedupe_key = ${'classroom_ready:' + confirmed.enrollmentId}`;
      expect(ready).toMatchObject({
        jobs: 1,
        payload: {
          version: 1,
          learningSpaceId: classroomId,
          startAt: slot!.lessons[0]!.startAt,
        },
      });

      // Reading the hold again does not provision twice.
      const countSpaces = () => prisma.$queryRaw`
        select count(*)::int as spaces from public.learning_spaces
         where org_id = ${ids.org}::uuid`;
      const before = await countSpaces();
      const again = await holds.get(ids.guardianUsers[0]!, ids.org, hold.holdId);
      expect(again.classroom).toEqual({
        status: 'ready',
        classroomId,
        channelId: confirmed.classroom!.channelId,
      });
      expect(again.classroom?.channelId).toEqual(expect.any(String));
      expect(await countSpaces()).toEqual(before);

      // A guardian linked later joins the classroom; one unlinked later leaves it.
      const newGuardian = randomUUID();
      const newGuardianProfile = randomUUID();
      await prisma.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status)
        values (${newGuardian}::uuid, ${ids.org}::uuid, null, 'active')`;
      await prisma.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
        values (${newGuardianProfile}::uuid, ${ids.org}::uuid, ${newGuardian}::uuid, 'guardian', 'New guardian')`;
      await prisma.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
        values (${ids.org}::uuid, ${ids.families[0]!}::uuid, ${newGuardian}::uuid, ${ids.childAccounts[0]!}::uuid, 'guardian')`;
      await prisma.$executeRaw`update public.family_links set deleted_at = now()
        where org_id = ${ids.org}::uuid and guardian_account_id = ${ids.coGuardian}::uuid`;
      const enrollment = () =>
        prisma.tutoringEnrollment.findUniqueOrThrow({
          where: { id: confirmed.enrollmentId! },
        });
      expect((await enrollment()).membersSyncRequestedAt).not.toBeNull();

      const memberSync = new ClassroomMemberSyncService(
        prisma as unknown as PrismaService,
      );
      await expect(
        memberSync.dispatchDue({ leaseOwner: 'spec-member-sync', limit: 100 }),
      ).resolves.toMatchObject({ synced: 1, failed: 0 });
      expect(await enrollment()).toMatchObject({
        membersSyncRequestedAt: null,
        membersSyncLeaseOwner: null,
      });
      const [members] = await prisma.$queryRaw<
        Array<{ space: string[]; channel: string[]; schedule: string[] }>
      >`
        select array(select profile_id::text from public.learning_space_participants
                      where learning_space_id = ${classroomId}::uuid order by 1) as space,
               array(select member.profile_id::text from public.channel_members member
                       join public.learning_space_channels link on link.channel_id = member.channel_id
                      where link.learning_space_id = ${classroomId}::uuid order by 1) as channel,
               array(select participant.profile_id::text from public.class_schedule_participants participant
                       join public.class_schedules schedule on schedule.id = participant.schedule_id
                      where schedule.source_learning_space_id = ${classroomId}::uuid order by 1) as schedule`;
      const expected = [
        ids.tutor,
        ids.learners[0]!,
        ids.guardianProfiles[0]!,
        newGuardianProfile,
      ].sort();
      expect(members).toEqual({ space: expected, channel: expected, schedule: expected });

      // Later tests expect the family's original guardians.
      await prisma.$executeRaw`update public.family_links set deleted_at = now()
        where org_id = ${ids.org}::uuid and guardian_account_id = ${newGuardian}::uuid`;
      await prisma.$executeRaw`update public.family_links set deleted_at = null
        where org_id = ${ids.org}::uuid and guardian_account_id = ${ids.coGuardian}::uuid`;
    },
  );

  withSupabase(
    'moves and skips a lesson against the live calendar, and tells the family in their inbox (#366, #367)',
    async () => {
      const [guardian, family] = [ids.guardianUsers[1]!, ids.families[1]!];
      await prisma.$executeRaw`
        update public.tutoring_class_offerings set default_payment_option = 'lesson_credit'
         where org_id = ${ids.org}::uuid`;
      const busy: string[] = [];
      try {
        await prisma.$transaction(async (tx) => {
          const account = await ensureBillingAccount(tx, {
            orgId: ids.org,
            familyId: family,
            currency: 'USD',
          });
          await postLedgerOperation(tx, {
            orgId: ids.org,
            billingAccountId: account.id,
            operationKey: `live-changes:${account.id}`,
            operation: { type: 'purchase', amountMinor: 100_000 },
            actor: { kind: 'stripe', id: null },
          });
        });
        // The last slot of next week is always well past the cancellation cutoff.
        const slot = (await slotFor(1)).at(-1)!;
        const hold = await holds.create(guardian, ids.org, {
          ...holdInput(1, slot),
          firstPurchase: 'first_lesson',
        });
        const confirmed = await holds.confirmWithCredit(guardian, ids.org, hold.holdId);
        expect(confirmed.classroom).toMatchObject({ status: 'ready' });
        const enrollmentId = confirmed.enrollmentId!;

        // Nothing is stubbed: the calendar is read through the Supabase API.
        const changes = new LessonChangesService(
          prisma as unknown as PrismaService,
          new SchedulesService(undefined, guard),
          new LessonChargesService(prisma as unknown as PrismaService),
          new BookingFunnel({ captureForUser: jest.fn() } as never),
        );
        const [lesson] = await changes.listFamilyUpcomingLessons(
          guardian,
          ids.org,
          family,
          enrollmentId,
        );
        expect(lesson!.startAt).toBe(slot.lessons[0]!.startAt);
        const occurrenceKey = lesson!.occurrenceKey;
        const options = async () =>
          (
            await changes.listFamilyRescheduleOptions(
              guardian,
              ids.org,
              family,
              enrollmentId,
              occurrenceKey,
            )
          ).map((option) => option.startAt);
        // The latest options are about two weeks out, past the near lookup window.
        const [free, tutorBusy, learnerBusy] = (await options()).slice(-3);
        for (const [startAt, profileId, role] of [
          [tutorBusy!, ids.tutor, 'educator'],
          [learnerBusy!, ids.learners[1]!, 'child'],
        ] as const) {
          const schedule = randomUUID();
          busy.push(schedule);
          await prisma.$executeRaw`
            insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind)
            values (${schedule}::uuid, ${ids.org}::uuid, 'Busy', ${new Date(startAt)},
                    ${new Date(Date.parse(startAt) + 3_600_000)}, 'private', 'class_session')`;
          await prisma.$executeRaw`
            insert into public.class_schedule_participants (org_id, schedule_id, profile_id, role)
            values (${ids.org}::uuid, ${schedule}::uuid, ${profileId}::uuid,
                    ${role}::public.class_schedule_participant_role)`;
        }
        const left = await options();
        expect(left).toContain(free);
        expect(left).not.toContain(tutorBusy);
        expect(left).not.toContain(learnerBusy);

        const move = (startAt: string) =>
          changes.confirmFamilyReschedule(guardian, ids.org, family, enrollmentId, {
            occurrenceKey,
            startAt,
            operationKey: `live-move:${enrollmentId}:${startAt}`,
          });
        for (const taken of [tutorBusy!, learnerBusy!])
          await expect(move(taken)).rejects.toThrow(
            'This replacement time is no longer available',
          );
        await expect(move(free!)).resolves.toMatchObject({ billingStatus: 'waiting' });
        // The calendar now shows the lesson at its new time only.
        const upcoming = await changes.listFamilyUpcomingLessons(
          guardian,
          ids.org,
          family,
          enrollmentId,
        );
        expect(upcoming.filter((next) => next.occurrenceKey === occurrenceKey)).toEqual([
          expect.objectContaining({ startAt: free }),
        ]);

        const before = await balancesOf(hold.holdId);
        await changes.confirmSkip(guardian, ids.org, family, enrollmentId, {
          occurrenceKey,
          expectedBillable: false,
          operationKey: `live-skip:${enrollmentId}`,
        });
        const after = await balancesOf(hold.holdId);
        expect(after.paid_available! - before.paid_available!).toBe(4500);

        // The queued notice goes through the real pipeline to the guardian's inbox.
        const pipeline = new EventPipelineService(
          new ActivityWorkerService(),
          new NotificationService(),
          {} as never,
          {} as never,
          { capture: () => undefined } as never,
        );
        const pushToken = `ExponentPushToken[spec-${randomUUID()}]`;
        await prisma.$executeRaw`
          insert into public.push_tokens (org_id, profile_id, token, platform)
          values (${ids.org}::uuid, ${ids.guardianProfiles[1]}::uuid, ${pushToken}, 'ios')`;
        // Only Expo is stubbed; every other request reaches local Supabase.
        const pushes: Array<Record<string, unknown>> = [];
        const realFetch = globalThis.fetch;
        const fetchSpy = jest
          .spyOn(globalThis, 'fetch')
          .mockImplementation(async (input, init) => {
            if (!String(input).startsWith('https://exp.host/'))
              return realFetch(input, init);
            const sent = JSON.parse(String(init!.body)) as typeof pushes;
            pushes.push(...sent);
            return Response.json({
              data: sent.map((_, index) => ({ status: 'ok', id: `ticket-${index}` })),
            });
          });
        try {
          for (const jobKind of [
            'activity.generate',
            'activity.project',
            'notification.prepare',
            'notification.deliver',
          ] as const)
            await pipeline.dispatchDueJobs({
              leaseOwner: 'spec-notices',
              orgId: ids.org,
              jobKinds: [jobKind],
            });
          // Pushes have their own worker.
          await pipeline.dispatchDueJobs({
            leaseOwner: 'spec-pushes',
            orgId: ids.org,
            pushOnly: true,
          });
        } finally {
          fetchSpy.mockRestore();
        }
        const inbox = await prisma.$queryRaw<
          Array<{ recipient: string; item: Record<string, unknown> }>
        >`
          select item.recipient_profile_id::text as recipient, to_jsonb(item) as item
            from public.activity_feed_items item
            join public.activity_events event on event.id = item.source_event_id
           where item.org_id = ${ids.org}::uuid
             and event.event_type = 'billing.lesson.credit_returned'`;
        expect(inbox.map((row) => row.recipient)).toEqual([ids.guardianProfiles[1]]);
        expect(JSON.stringify(inbox[0]!.item)).toContain(
          '$45.00 returned to your credit',
        );
        // The same amount reaches the guardian's phone, and opens Billing.
        expect(
          pushes.filter((push) => String(push.title).includes('returned to your credit')),
        ).toEqual([
          expect.objectContaining({
            to: pushToken,
            title: '$45.00 returned to your credit',
            data: expect.objectContaining({ prefKey: 'billing' }),
          }),
        ]);
        // No email provider is connected, and the job says so (#184).
        const emails = await prisma.$queryRaw<Array<{ status: string }>>`
          select status from public.event_pipeline_jobs
           where org_id = ${ids.org}::uuid and job_kind = 'notification.deliver'
             and payload ->> 'deliveryChannel' = 'email'
             and payload ->> 'title' = '$45.00 returned to your credit'`;
        expect(emails).toEqual([{ status: 'suppressed' }]);
      } finally {
        for (const schedule of busy)
          await prisma.$executeRaw`update public.class_schedules set deleted_at = now() where id = ${schedule}::uuid`;
        await prisma.$executeRaw`
          update public.tutoring_class_offerings set default_payment_option = 'pay_after'
           where org_id = ${ids.org}::uuid`;
      }
    },
  );

  it('retries a failed classroom from the worker with backoff, and reads never provision', async () => {
    const [slot] = await slotFor(0);
    const hold = await holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slot!));
    // A schedule outage during confirmation: the booking is confirmed, the classroom is not.
    const prismaService = prisma as unknown as PrismaService;
    const failingHolds = new BookingHoldsService(
      prismaService,
      new ClassroomProvisioningService(prismaService, {
        replaceSchedulesForLearningSpaceAs: jest
          .fn()
          .mockRejectedValue(new Error('Schedules unavailable')),
      } as unknown as SchedulesService),
    );
    const confirmed = await failingHolds.acceptPayAfter(
      ids.guardianUsers[0]!,
      ids.org,
      hold.holdId,
      { termsVersion: hold.payAfterTerms!.version },
    );
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      classroom: { status: 'setting_up', classroomId: null },
    });
    const queued = () =>
      prisma.tutoringEnrollment.findUniqueOrThrow({
        where: { id: confirmed.enrollmentId! },
      });
    const failed = await queued();
    expect(failed).toMatchObject({
      provisioningStatus: 'pending',
      provisioningAttempts: 1,
      provisioningLeaseOwner: null,
    });
    expect(failed.lastProvisioningError).toBeTruthy();
    expect(failed.provisioningNextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Reading the hold is a pure query.
    await holds.get(ids.guardianUsers[0]!, ids.org, hold.holdId);
    expect((await queued()).provisioningAttempts).toBe(1);

    // The worker skips it until its backoff has passed, then picks it up.
    const worker = new ClassroomProvisioningService(
      prismaService,
      new SchedulesService(undefined, guard),
    );
    await worker.dispatchDue({ leaseOwner: 'spec-worker', limit: 100 });
    expect((await queued()).provisioningAttempts).toBe(1);
    await prisma.tutoringEnrollment.update({
      where: { id: confirmed.enrollmentId! },
      data: { provisioningNextAttemptAt: new Date(Date.now() - 1000) },
    });
    await worker.dispatchDue({ leaseOwner: 'spec-worker', limit: 100 });
    const retried = await queued();
    if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
      expect(retried.provisioningStatus).toBe('provisioned');
      const again = await holds.get(ids.guardianUsers[0]!, ids.org, hold.holdId);
      expect(again.classroom).toEqual({
        status: 'ready',
        classroomId: retried.classroomId,
        channelId: expect.any(String),
      });
    } else {
      // Supabase is stubbed, so the retry fails too and backs off further.
      expect(retried.provisioningAttempts).toBe(2);
    }
  });

  it('rechecks the tutor’s notice at confirmation and frees a hold that no longer gives it', async () => {
    const [slot] = await slotFor(1);
    const hold = await holds.create(ids.guardianUsers[1]!, ids.org, holdInput(1, slot!));
    // The family took so long that the first lesson no longer has the notice the
    // offering promised the tutor when the time was held.
    await prisma.$executeRaw`
      update public.booking_holds
         set quote = jsonb_set(quote, '{policy,newClassNoticeDays}', '60'::jsonb)
       where id = ${hold.holdId}::uuid`;

    const error = await holds
      .acceptPayAfter(ids.guardianUsers[1]!, ids.org, hold.holdId, {
        termsVersion: hold.payAfterTerms!.version,
      })
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({ code: 'notice_too_short' });
    expect(
      await prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.holdId } }),
    ).toMatchObject({ status: 'expired' });
    expect(
      await prisma.$queryRaw`
        select count(*)::int as active from public.booking_occurrence_claims
         where hold_id = ${hold.holdId}::uuid and active`,
    ).toEqual([{ active: 0 }]);
    expect(
      await prisma.tutoringEnrollment.count({ where: { holdId: hold.holdId } }),
    ).toBe(0);
  });

  it('offers no more teaching than the tutor’s weekly commitment', async () => {
    const [slot] = await slotFor(0);
    const hold = await holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slot!));
    // A different hour in the same week, so only the weekly commitment stands in the way.
    const otherSlot = (await slotFor(1)).find(
      (candidate) => candidate.lessons[0]!.startAt !== hold.lessons[0]!.startAt,
    )!;
    const setCommitment = (hours: number) => prisma.$executeRaw`
      update public.educator_availabilities set weekly_commitment = ${hours}
       where org_id = ${ids.org}::uuid and profile_id = ${ids.tutor}::uuid`;
    try {
      // One hour a week, already taken by the held lessons.
      await setCommitment(1);
      // Every slot this week would add a second hour to it.
      expect(await slotFor(1)).toEqual([]);
      const error = await holds
        .create(ids.guardianUsers[1]!, ids.org, holdInput(1, otherSlot))
        .catch((caught) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({ code: 'slot_unavailable' });

      // With room to spare the same time is offered again.
      await setCommitment(40);
      expect((await slotFor(1)).length).toBeGreaterThan(0);
    } finally {
      await setCommitment(0);
      await holds.release(ids.guardianUsers[0]!, ids.org, hold.holdId);
    }
  }, 60_000);

  it('lets staff book for a family, send the link, and confirm pay-after with recorded consent (TASK-033)', async () => {
    requireBillingStaff.mockResolvedValue(ids.staff);
    const search = await slots.searchForFamily(ids.staffUser, ids.org, {
      learnerProfileId: ids.learners[0]!,
      subjectId: ids.subject,
      weekStart: nextMonday(),
      displayTimezone: 'UTC',
    });
    expect(search.status).toBe('ready');
    const slot = search.status === 'ready' ? search.slots.at(-1)! : undefined;
    const before = Date.now();
    const hold = await holds.createForFamily(ids.staffUser, ids.org, {
      ...holdInput(0, slot!),
      billingFamilyId: ids.families[0]!,
    });
    const row = await prisma.bookingHold.findUniqueOrThrow({
      where: { id: hold.holdId },
    });
    expect(row).toMatchObject({ createdByKind: 'staff', createdByAccountId: ids.staff });
    // The staff hold time (48 hours by default), not the family's minutes.
    expect(row.expiresAt.getTime() - before).toBeGreaterThan(47 * 60 * 60_000);
    // The family's guardian sees and can finish the staff-made hold.
    await expect(
      holds.get(ids.guardianUsers[0]!, ids.org, hold.holdId),
    ).resolves.toMatchObject({ status: 'held' });

    // Each send is a new notice to every billing guardian, linking to the hold.
    await holds.sendPaymentRequest(ids.staffUser, ids.org, hold.holdId);
    await holds.sendPaymentRequest(ids.staffUser, ids.org, hold.holdId);
    const requests = await prisma.$queryRaw<
      Array<{ holdId: string; recipients: string[] }>
    >`
      select payload ->> 'holdId' as "holdId",
             array(select jsonb_array_elements_text(payload -> 'recipientProfileIds')) as recipients
        from public.event_outbox
       where org_id = ${ids.org}::uuid and payload ->> 'verb' = 'billing.booking.payment_request'
    `;
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ holdId: hold.holdId });
    expect(requests[0]!.recipients.sort()).toEqual(
      [ids.guardianProfiles[0]!, ids.coGuardianProfile].sort(),
    );

    // Staff confirm pay-after for the guardian who agreed by phone.
    await expect(
      holds.confirmPayAfterForFamily(ids.staffUser, ids.org, hold.holdId, {
        termsVersion: hold.payAfterTerms!.version,
        payingGuardianAccountId: ids.guardians[1]!,
        consentNote: 'Agreed by phone',
      }),
    ).rejects.toMatchObject({ response: { code: 'paying_guardian_invalid' } });
    const confirmed = await holds.confirmPayAfterForFamily(
      ids.staffUser,
      ids.org,
      hold.holdId,
      {
        termsVersion: hold.payAfterTerms!.version,
        payingGuardianAccountId: ids.guardians[0]!,
        consentNote: 'Agreed by phone on 6 Dec at 10:05',
      },
    );
    expect(confirmed.status).toBe('confirmed');
    await expect(
      prisma.tutoringEnrollment.findUniqueOrThrow({
        where: { id: confirmed.enrollmentId! },
      }),
    ).resolves.toMatchObject({
      confirmedByKind: 'staff',
      confirmedByAccountId: ids.staff,
      confirmationMethod: 'staff_phone_terms',
      payingGuardianAccountId: ids.guardians[0],
    });
    const consent = await billingAudit(prisma).findFirst({
      where: { orgId: ids.org, action: 'pay_after_consent_recorded' },
    });
    expect(consent).toMatchObject({
      actorId: ids.staff,
      targetId: confirmed.enrollmentId,
      reason: 'Agreed by phone on 6 Dec at 10:05',
    });
    // A confirmed booking cannot be re-sent.
    await expect(
      holds.sendPaymentRequest(ids.staffUser, ids.org, hold.holdId),
    ).rejects.toMatchObject({ response: { code: 'hold_expired' } });
  });

  it('lets a billing guardian add a missing grade in the flow, once, and only for their learner', async () => {
    const [guardian, learner] = [ids.guardianUsers[1]!, ids.learners[1]!];
    await prisma.$executeRaw`update public.child_profile_grade_level set deleted_at = now()
      where org_id = ${ids.org}::uuid and profile_id = ${learner}::uuid`;
    try {
      const before = await slots.options(guardian, ids.org);
      expect(before.learners).toEqual([
        expect.objectContaining({ learnerProfileId: learner, gradeRequired: true }),
      ]);
      await expect(
        slots.setLearnerGrade(guardian, ids.org, learner, 'not a grade'),
      ).rejects.toBeInstanceOf(BadRequestException);
      // Another family's guardian cannot set it.
      await expect(
        slots.setLearnerGrade(ids.guardianUsers[0]!, ids.org, learner, 'Grade 6'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      // A label is accepted and stored as the canonical grade id tutors match on.
      const after = await slots.setLearnerGrade(guardian, ids.org, learner, 'Grade 6');
      expect(after.learners).toEqual([
        expect.objectContaining({ learnerProfileId: learner, gradeRequired: false }),
      ]);
      const [row] = await prisma.$queryRaw<Array<{ gradeId: string }>>`
        select grade_id as "gradeId" from public.child_profile_grade_level
         where org_id = ${ids.org}::uuid and profile_id = ${learner}::uuid and deleted_at is null`;
      expect(row?.gradeId).toBe('grade_6');
      // Changing a grade stays in the profile.
      await expect(
        slots.setLearnerGrade(guardian, ids.org, learner, 'Grade 7'),
      ).rejects.toMatchObject({ response: { code: 'grade_already_set' } });
    } finally {
      // The seed's tutors teach 'grade-6'; put the fixture back for later tests.
      await prisma.$executeRaw`update public.child_profile_grade_level
        set grade_id = 'grade-6', deleted_at = null
        where org_id = ${ids.org}::uuid and profile_id = ${learner}::uuid`;
    }
  });

  it('offers only subjects a tutor teaches, so other subjects go to a class request', async () => {
    const untaught = randomUUID();
    await prisma.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key)
      values (${untaught}::uuid, ${ids.org}::uuid, 'Latin', 'latin')`;
    try {
      const listed = await slots.options(ids.guardianUsers[0]!, ids.org);
      expect(listed.subjects.map((row) => row.subjectId)).toEqual([ids.subject]);
      // The staff settings screen names the same gap.
      const missing = async (subjectId: string) =>
        (
          await new BillingAdjustmentsService(prisma as never).overview(
            ids.staffUser,
            ids.org,
          )
        ).subjects.find((row) => row.id === subjectId)?.missing;
      expect(await missing(ids.subject)).toEqual([]);
      expect(await missing(untaught)).toEqual([
        'default_rate',
        'class_offering',
        'tutor',
      ]);
      // A tutor without one-to-one availability does not make a subject bookable.
      await prisma.$executeRaw`update public.educator_availabilities
        set class_types = array['group'] where org_id = ${ids.org}::uuid`;
      const none = await slots.options(ids.guardianUsers[0]!, ids.org);
      expect(none.subjects).toEqual([]);
      expect(await missing(ids.subject)).toEqual(['tutor']);
      // Without a default meeting provider no subject is bookable either.
      await prisma.$executeRaw`update public.educator_availabilities
        set class_types = array['one-one'] where org_id = ${ids.org}::uuid`;
      await prisma.orgClassroomDefaults.update({
        where: { orgId: ids.org },
        data: { meetingProvider: null },
      });
      expect((await slots.options(ids.guardianUsers[0]!, ids.org)).subjects).toEqual([]);
      expect(await missing(ids.subject)).toEqual(['meeting_provider']);
    } finally {
      await prisma.$executeRaw`update public.educator_availabilities
        set class_types = array['one-one'] where org_id = ${ids.org}::uuid`;
      await prisma.orgClassroomDefaults.update({
        where: { orgId: ids.org },
        data: { meetingProvider: 'zoom' },
      });
      await prisma.$executeRaw`delete from public.org_subject_catalog where id = ${untaught}::uuid`;
    }
  });

  it('lists bookable tutors and narrows the weekly search to the chosen one', async () => {
    const listed = await slots.tutors(ids.guardianUsers[0]!, ids.org, {
      learnerProfileId: ids.learners[0]!,
      subjectId: ids.subject,
    });
    expect(listed).toEqual({
      status: 'ready',
      tutors: [{ tutorProfileId: ids.tutor, displayName: expect.any(String) }],
    });

    const query = {
      learnerProfileId: ids.learners[0]!,
      subjectId: ids.subject,
      weekStart: nextMonday(),
      displayTimezone: 'UTC',
    };
    const chosen = await slots.search(ids.guardianUsers[0]!, ids.org, {
      ...query,
      tutorProfileId: ids.tutor,
    });
    expect(chosen.status).toBe('ready');
    if (chosen.status !== 'ready') return;
    expect(chosen.slots.length).toBeGreaterThan(0);
    expect(chosen.slots.every((slot) => slot.tutor.profileId === ids.tutor)).toBe(true);

    // A tutor who does not teach this subject and grade gives no times.
    const other = await slots.search(ids.guardianUsers[0]!, ids.org, {
      ...query,
      tutorProfileId: randomUUID(),
    });
    expect(other).toMatchObject({ status: 'ready', slots: [] });

    requireBillingStaff.mockResolvedValue(ids.staff);
    await expect(
      slots.tutorsForFamily(ids.staffUser, ids.org, {
        learnerProfileId: ids.learners[0]!,
        subjectId: ids.subject,
      }),
    ).resolves.toEqual(listed);
    await expect(
      slots.tutors(ids.guardianUsers[1]!, ids.org, {
        learnerProfileId: ids.learners[0]!,
        subjectId: ids.subject,
      }),
    ).rejects.toThrow();
  });

  it('never lets a learner signed in to the app book for themselves', async () => {
    await expect(
      slots.search(ids.learnerUser, ids.org, {
        learnerProfileId: ids.learners[1]!,
        subjectId: ids.subject,
        weekStart: nextMonday(),
        displayTimezone: 'UTC',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('asks for a card only when the academy takes card payments, and not once one is saved', async () => {
    const [slot] = await slotFor(0);
    const guardian = ids.guardianUsers[0]!;
    const hold = await holds.create(guardian, ids.org, holdInput(0, slot!));
    expect(hold.cardOffer).toBeNull();
    await prisma.$executeRaw`insert into public.org_payment_providers (org_id, provider, status, external_account_id, charges_enabled)
      values (${ids.org}::uuid, 'stripe', 'active', 'acct_offer', true)
      on conflict (org_id, provider) do update
        set status = 'active', external_account_id = 'acct_offer', charges_enabled = true`;
    const offer = async () => (await holds.get(guardian, ids.org, hold.holdId)).cardOffer;
    await expect(offer()).resolves.toEqual({
      familyId: ids.families[0],
      savedCard: null,
      autopay: false,
      // Credit pays for this class, so auto-reload is offered with amounts for it.
      autoReload:
        hold.paymentOption === 'lesson_credit'
          ? {
              thresholdMinor: expect.any(Number),
              reloadMinor: expect.any(Number),
              weeklyCapMinor: expect.any(Number),
            }
          : null,
    });
    const account = await prisma.familyBillingAccount.upsert({
      where: {
        orgId_familyId_currency: {
          orgId: ids.org,
          familyId: ids.families[0]!,
          currency: hold.currency,
        },
      },
      create: { orgId: ids.org, familyId: ids.families[0]!, currency: hold.currency },
      update: {},
    });
    const card = await prisma.familyPaymentMethod.create({
      data: {
        orgId: ids.org,
        billingAccountId: account.id,
        currency: hold.currency,
        provider: 'stripe',
        stripeAccountId: 'acct_offer',
        stripeCustomerId: 'cus_offer',
        stripePaymentMethodId: 'pm_offer',
        status: 'active',
        cardBrand: 'visa',
        cardLast4: '4242',
      },
    });
    await expect(offer()).resolves.toMatchObject({
      savedCard: { brand: 'visa', last4: '4242' },
      autopay: false,
    });
    await prisma.familyPaymentMethod.delete({ where: { id: card.id } });
    await prisma.orgPaymentProvider.deleteMany({ where: { orgId: ids.org } });
    await holds.release(guardian, ids.org, hold.holdId);
  });

  it('refuses another family’s guardian access to a hold', async () => {
    const [slot] = await slotFor(0);
    const hold = await holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slot!));
    await expect(holds.get(ids.guardianUsers[1]!, ids.org, hold.holdId)).rejects.toThrow(
      'Billing permission required',
    );
    await holds.release(ids.guardianUsers[0]!, ids.org, hold.holdId);
  });

  it('sends a pay-after booking from a family with a past-due bill to staff for approval (TASK-023)', async () => {
    requireBillingStaff.mockResolvedValue(ids.staff);
    const account = await prisma.familyBillingAccount.upsert({
      where: {
        orgId_familyId_currency: {
          orgId: ids.org,
          familyId: ids.families[1]!,
          currency: 'USD',
        },
      },
      create: { orgId: ids.org, familyId: ids.families[1]!, currency: 'USD' },
      update: {},
    });
    await prisma.billingDocument.create({
      data: {
        orgId: ids.org,
        billingAccountId: account.id,
        currency: 'USD',
        kind: 'lessons_bill',
        status: 'issued',
        number: 901n,
        issuedAt: new Date('2026-01-03T00:00:00Z'),
        dueDate: new Date('2026-01-13T00:00:00Z'),
        periodMonth: new Date('2025-12-01T00:00:00Z'),
        subtotalMinor: 9000n,
        totalDueMinor: 9000n,
        generationKey: `past-due-spec-${randomUUID()}`,
      },
    });
    const [slot] = (await slotFor(1)).slice(-1);
    const hold = await holds.create(ids.guardianUsers[1]!, ids.org, holdInput(1, slot!));
    const termsVersion = hold.payAfterTerms!.version;
    for (let attempt = 0; attempt < 2; attempt += 1)
      await expect(
        holds.acceptPayAfter(ids.guardianUsers[1]!, ids.org, hold.holdId, {
          termsVersion,
        }),
      ).rejects.toMatchObject({ response: { code: 'past_due_needs_approval' } });
    expect(
      await prisma.tutoringEnrollment.count({
        where: { orgId: ids.org, holdId: hold.holdId },
      }),
    ).toBe(0);
    // One request per hold, however often the guardian retries.
    expect(
      await billingAudit(prisma).count({
        where: {
          orgId: ids.org,
          action: 'pay_after_approval_requested',
          targetId: hold.holdId,
        },
      }),
    ).toBe(1);

    const approved = await holds.approvePastDueBooking(
      ids.staffUser,
      ids.org,
      hold.holdId,
      {
        note: 'Family agreed a payment plan',
      },
    );
    expect(approved).toMatchObject({ confirmed: true, hold: { status: 'confirmed' } });
    await expect(
      prisma.tutoringEnrollment.findUniqueOrThrow({
        where: { id: approved.hold!.enrollmentId! },
      }),
    ).resolves.toMatchObject({
      confirmedByKind: 'staff',
      confirmationMethod: 'self_service',
      payingGuardianAccountId: ids.guardians[1],
    });
  });

  it('declines a past-due pay-after booking, releasing the time and telling the family (TASK-023)', async () => {
    requireBillingStaff.mockResolvedValue(ids.staff);
    const account = await prisma.familyBillingAccount.upsert({
      where: {
        orgId_familyId_currency: {
          orgId: ids.org,
          familyId: ids.families[0]!,
          currency: 'USD',
        },
      },
      create: { orgId: ids.org, familyId: ids.families[0]!, currency: 'USD' },
      update: {},
    });
    await prisma.billingDocument.create({
      data: {
        orgId: ids.org,
        billingAccountId: account.id,
        currency: 'USD',
        kind: 'lessons_bill',
        status: 'issued',
        number: 902n,
        issuedAt: new Date('2026-01-03T00:00:00Z'),
        dueDate: new Date('2026-01-13T00:00:00Z'),
        periodMonth: new Date('2025-12-01T00:00:00Z'),
        subtotalMinor: 9000n,
        totalDueMinor: 9000n,
        generationKey: `past-due-decline-spec-${randomUUID()}`,
      },
    });
    const [slot] = (await slotFor(0)).slice(-1);
    const hold = await holds.create(ids.guardianUsers[0]!, ids.org, holdInput(0, slot!));
    await expect(
      holds.acceptPayAfter(ids.guardianUsers[0]!, ids.org, hold.holdId, {
        termsVersion: hold.payAfterTerms!.version,
      }),
    ).rejects.toMatchObject({ response: { code: 'past_due_needs_approval' } });

    for (let attempt = 0; attempt < 2; attempt += 1)
      await expect(
        holds.declinePastDueBooking(ids.staffUser, ids.org, hold.holdId, {
          note: 'Balance unpaid since January',
        }),
      ).resolves.toEqual({ holdId: hold.holdId, declined: true });

    await expect(
      prisma.bookingHold.findUniqueOrThrow({ where: { id: hold.holdId } }),
    ).resolves.toMatchObject({ status: 'released' });
    expect(
      await billingAudit(prisma).count({
        where: {
          orgId: ids.org,
          action: 'pay_after_past_due_declined',
          targetId: ids.families[0]!,
        },
      }),
    ).toBe(1);
    const [notice] = await prisma.$queryRaw<Array<{ count: bigint }>>`
      select count(*) as count from public.event_outbox
       where dedupe_key = ${`billing_notice:hold:${hold.holdId}:past_due_declined`}
    `;
    expect(Number(notice!.count)).toBe(1);
    await expect(
      holds.approvePastDueBooking(ids.staffUser, ids.org, hold.holdId, {
        note: 'Changed my mind',
      }),
    ).rejects.toMatchObject({ response: { code: 'approval_declined' } });
  });

  it('gives a pay-after learner one introductory offer per subject (ADR-017)', async () => {
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set introductory_offer = 'first_week_free', late_cancel_allowance_per_month = 1
       where org_id = ${ids.org}::uuid
    `;
    const [slot] = await slotFor(1);
    expect(slot!.lessons[0]!.priceMinor).toBe(0);
    const hold = await holds.create(ids.guardianUsers[1]!, ids.org, holdInput(1, slot!));
    expect(hold).toMatchObject({
      paymentOption: 'pay_after',
      introductoryOffer: { type: 'first_week_free', freeLessonCount: 1 },
    });
    const confirmed = await holds.acceptPayAfter(
      ids.guardianUsers[1]!,
      ids.org,
      hold.holdId,
      { termsVersion: hold.payAfterTerms!.version },
    );
    // #370: a later change to the offering leaves this booking's terms alone.
    await prisma.$executeRaw`
      update public.tutoring_class_offerings set late_cancel_allowance_per_month = 5
       where org_id = ${ids.org}::uuid
    `;
    expect(
      await prisma.tutoringEnrollment.findUniqueOrThrow({
        where: { id: confirmed.enrollmentId! },
      }),
    ).toMatchObject({
      policySnapshot: expect.objectContaining({ lateCancelAllowancePerMonth: 1 }),
    });
    expect(
      await prisma.tutoringIntroductoryOfferRedemption.findMany({
        where: { orgId: ids.org },
      }),
    ).toEqual([
      expect.objectContaining({
        enrollmentId: confirmed.enrollmentId,
        learnerProfileId: ids.learners[1],
        offerType: 'first_week_free',
      }),
    ]);

    // A different offer type for the same subject is not a second free lesson.
    await prisma.$executeRaw`
      update public.tutoring_class_offerings
         set introductory_offer = 'first_recurring_lesson_free'
       where org_id = ${ids.org}::uuid
    `;
    const again = await slotFor(1);
    expect(again.every((next) => next.lessons[0]!.priceMinor > 0)).toBe(true);
  });
});
