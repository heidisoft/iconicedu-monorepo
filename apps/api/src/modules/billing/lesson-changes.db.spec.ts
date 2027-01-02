/**
 * Staff lesson changes and dated classroom changes through billing, against a
 * real Postgres with the Supabase migrations applied (TASK-014, TASK-015,
 * TASK-016, TEST-004, TEST-005). Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest lesson-changes.db
 *
 * Each test runs in one transaction that is rolled back.
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  ensureBillingAccount,
  postLedgerOperation,
  readBalances,
  readLessonReservation,
} from './credit-ledger.repository';
import { BillingPricingService } from './billing-pricing.service';
import { LessonChargesService } from './lesson-charges.service';
import { BookingFunnel } from '../booking/booking-funnel';
import { LessonChangesService } from '../booking/lesson-changes.service';
import { findBookedEnrollment } from '../booking/booked-session';
import { SessionAttendanceService } from '../booking/session-attendance.service';
import { StaffHomeService } from '../staff-home/staff-home.service';
import { StaffSessionsService } from '../booking/staff-sessions.service';
import { EnrollmentChangesService } from '../booking/enrollment-changes.service';
import { CreditRefundsService } from './credit-refunds.service';
import { FamilyCurrenciesService } from './family-currencies.service';
import { BillingStaffAreaService } from './billing-staff-area.service';
import { approveTutorRateWithAudit } from './tutor-rate-approval';
import { studentPricingOn } from './class-pay-share';
import { priceEnrolledLesson } from './lesson-charge.reader';
import { readEarningFacts } from './tutor-earnings.reader';
import { TutorEarningsService } from './tutor-earnings.service';
import * as billingStaff from './require-billing-staff';
import { readApprovedCancellationTerms } from './tutor-cancellation-terms';
import { TutorCancellationTermsService } from './tutor-cancellation-terms.service';
import * as supabaseService from '@iconicedu/api/lib/supabase/service';
import * as teamAccess from '@iconicedu/api/lib/auth/team-access';
import { billingAudit } from '../../../test/billing-audit';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

// 2037 and 2038 have the calendar of 2026 and 2027, so weekdays read naturally and
// today is always before these lessons, as the database clock and triggers expect.
const FIRST = new Date('2038-01-05T17:00:00.000Z');
const SECOND = new Date('2038-01-12T17:00:00.000Z');
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

describeDb('lesson changes through billing (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  async function inRollback(
    run: (
      service: LessonChargesService,
      tx: Prisma.TransactionClient,
      ids: Fixture,
      scoped: PrismaService,
    ) => Promise<void>,
  ) {
    try {
      await prisma.$transaction(
        async (tx) => {
          const ids = await seed(tx);
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          });
          const service = new LessonChargesService(scoped as unknown as PrismaService);
          // A cancelled lesson is off the calendar: the lookup no longer finds it.
          service.useOccurrenceLookup(async (_org, _schedule, start) =>
            cancelledKeys.has(start.getTime())
              ? null
              : { endAt: minutesAfter(start, 60) },
          );
          await run(service, tx, ids, scoped as unknown as PrismaService);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      );
    } catch (error) {
      if (error instanceof Rollback) return;
      throw error;
    }
    throw new Error('Expected fixture transaction to roll back');
  }

  const cancelledKeys = new Set<number>();
  beforeEach(() => cancelledKeys.clear());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function familyChanges(
    tx: Prisma.TransactionClient,
    ids: Fixture,
    scoped: PrismaService,
    billing: LessonChargesService,
    now: Date,
  ) {
    const authId = randomUUID();
    const recurrence = randomUUID();
    await tx.$executeRaw`insert into auth.users (id) values (${authId}::uuid)`;
    await tx.$executeRaw`update public.accounts set auth_user_id = ${authId}::uuid, status = 'active' where id = ${ids.staff}::uuid`;
    await tx.$executeRaw`insert into public.profiles (org_id, account_id, kind)
      values (${ids.org}::uuid, ${ids.staff}::uuid, 'guardian')`;
    await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.staff}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
    await tx.$executeRaw`insert into public.class_schedule_recurrence (id, org_id, schedule_id, frequency)
      values (${recurrence}::uuid, ${ids.org}::uuid, ${ids.schedule}::uuid, 'weekly')`;
    const analytics = { captureForUser: jest.fn() };
    const changes = new LessonChangesService(
      scoped,
      {} as never,
      billing,
      new BookingFunnel(analytics as never),
    );
    changes.now = () => now;
    changes.listOccurrences = async () => [
      {
        scheduleId: ids.schedule,
        occurrenceKey: FIRST,
        startAt: FIRST,
        endAt: minutesAfter(FIRST, 60),
      },
    ];
    return { authId, recurrence, changes, analytics };
  }

  async function fundLesson(tx: Prisma.TransactionClient, ids: Fixture, key: Date) {
    const account = await ensureBillingAccount(tx, {
      orgId: ids.org,
      familyId: ids.family,
      currency: 'USD',
    });
    await postLedgerOperation(tx, {
      orgId: ids.org,
      billingAccountId: account.id,
      operationKey: `purchase:${ids.enrollment}:${key.toISOString()}`,
      operation: { type: 'purchase', amountMinor: 4500 },
      actor: { kind: 'stripe', id: null },
    });
    await postLedgerOperation(tx, {
      orgId: ids.org,
      billingAccountId: account.id,
      operationKey: `reserve:${ids.enrollment}:${key.toISOString()}`,
      operation: { type: 'reservation', amountMinor: 4500 },
      lesson: {
        enrollmentId: ids.enrollment,
        occurrenceKey: key,
        learnerProfileId: ids.learner,
      },
      actor: { kind: 'stripe', id: null },
    });
    return account;
  }

  async function cancel(
    tx: Prisma.TransactionClient,
    ids: Fixture,
    key: Date,
    cancellation: 'tutor' | 'family_late' | 'family_on_time',
    createdAt: Date,
  ) {
    cancelledKeys.add(key.getTime());
    await tx.tutoringLessonChange.create({
      data: {
        orgId: ids.org,
        enrollmentId: ids.enrollment,
        scheduleId: ids.schedule,
        occurrenceKey: key,
        kind: 'cancellation',
        cancellation,
        policySnapshot: { cancellationCutoffHours: 24, lateCancellationBillable: true },
        scheduledStartAt: key,
        scheduledEndAt: minutesAfter(key, 60),
        reason: 'Spec cancellation',
        actorAccountId: ids.staff,
        operationKey: `cancel:${key.toISOString()}:${cancellation}`,
        createdAt,
      },
    });
  }

  it('holds an approved classroom rate increase for the notice period and tells the family once (#369)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const now = new Date('2037-12-20T12:00:00.000Z');
      await familyChanges(tx, ids, scoped, service, now);
      await tx.$executeRaw`insert into public.org_billing_settings
          (org_id, effective_from, currency, billing_timezone, rate_change_notice_days, created_by_account_id)
        values (${ids.org}::uuid, '2037-12-01', 'USD', 'UTC', 30, ${ids.staff}::uuid)`;
      const submit = (amount: number, effectiveFrom: string) =>
        tx.tutoringPricingSetting.create({
          data: {
            orgId: ids.org,
            kind: 'tutor_classroom_rate',
            classroomId: ids.classroom,
            tutorProfileId: ids.tutor,
            currency: 'USD',
            amount,
            effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`),
            createdAt: now,
          },
        });
      const approve = (settingId: string) =>
        approveTutorRateWithAudit(scoped, {
          orgId: ids.org,
          settingId,
          staffActorId: ids.staff,
          reason: 'Spec approval',
          requestSource: 'spec',
          approvedAt: now,
        });
      const priceOn = async (billingDate: string) => {
        const { snapshot } = await priceEnrolledLesson(tx.tutoringPricingSetting, {
          orgId: ids.org,
          currency: 'USD',
          subjectId: ids.subject,
          tutorProfileId: ids.tutor,
          classroomId: ids.classroom,
          pricedAt: new Date(Date.now() + 60_000),
          baseMinutes: 60,
          startAt: new Date(`${billingDate}T17:00:00.000Z`),
          billingDate,
          scheduledMinutes: 60,
          now,
          student: { learnerProfileId: ids.learner, share: null },
        });
        return snapshot.familySubtotalMinor;
      };

      const raise = await submit(5000, '2038-01-01');
      await expect(approve(raise.id)).resolves.toEqual({
        status: 'approved',
        effectiveFrom: '2038-01-19',
        noticeDays: 30,
      });
      await expect(approve(raise.id)).resolves.toEqual({ status: 'unchanged' });
      expect(await priceOn('2038-01-12')).toBe(4500);
      expect(await priceOn('2038-01-19')).toBe(5500);

      const cut = await submit(4800, '2038-01-26');
      await expect(approve(cut.id)).resolves.toEqual({ status: 'approved' });
      expect(await priceOn('2038-01-26')).toBe(5300);

      const notices = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid
           and payload ->> 'verb' = 'billing.classroom.price_changed'
         order by payload ->> 'effectiveFrom'`;
      expect(notices.map((row) => row.payload)).toEqual([
        expect.objectContaining({
          previousAmountMinor: 4500,
          amountMinor: 5500,
          effectiveFrom: '2038-01-19',
        }),
        expect.objectContaining({
          previousAmountMinor: 5500,
          amountMinor: 5300,
          effectiveFrom: '2038-01-26',
        }),
      ]);
    }));

  it('lets staff decide a rate a tutor asked for in one class before ADR-043, and shows them the answer', () =>
    inRollback(async (_service, tx, ids, scoped) => {
      const tutorAuth = randomUUID();
      const approver = randomUUID();
      await tx.$executeRaw`insert into auth.users (id) values (${tutorAuth}::uuid)`;
      await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid, status = 'active'
         where id = (select account_id from public.profiles where id = ${ids.tutor}::uuid)`;
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.staff}::uuid`;
      await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
        values (${approver}::uuid, ${ids.org}::uuid, ${ids.staff}::uuid, 'staff')`;
      await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
        values (${ids.org}::uuid, ${ids.staff}::uuid, 'owner')`;
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const pricing = new BillingPricingService(scoped);
      const ask = (amount: number) =>
        tx.tutoringPricingSetting.create({
          data: {
            orgId: ids.org,
            kind: 'tutor_classroom_rate',
            classroomId: ids.classroom,
            tutorProfileId: ids.tutor,
            currency: 'USD',
            amount,
            effectiveFrom: new Date('2099-01-01T00:00:00.000Z'),
          },
        });
      jest
        .spyOn(teamAccess, 'requireOrgPermissionOn')
        .mockResolvedValue({ accountId: ids.staff } as never);
      const own = async () =>
        (await pricing.listTutorRates('auth', ids.org, ids.tutor, 'USD', '2098-12-01'))
          .classrooms[0]!;

      await tx.tutoringRateBound.create({
        data: {
          orgId: ids.org,
          subjectId: ids.subject,
          currency: 'USD',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          minimum: 3000,
          maximum: 6000,
          allowTutorSubmission: true,
          requireStaffApproval: true,
        },
      });
      const asked = await ask(5000);
      expect(await own()).toMatchObject({
        rateBounds: { minimumMinor: 3000, maximumMinor: 6000 },
        pendingRate: { amountMinor: 5000 },
        declinedRate: null,
      });

      await pricing.decline('staff', ids.org, asked.id, 'Too high for now');
      expect(await pricing.listPending('staff', ids.org)).toEqual([]);
      await expect(
        pricing.approve('staff', ids.org, asked.id, 'Changed my mind'),
      ).resolves.toEqual({ status: 'unchanged' });
      expect(await own()).toMatchObject({
        pendingRate: null,
        declinedRate: { amountMinor: 5000, reason: 'Too high for now' },
      });

      // The same start date is free again, and the new request replaces the refusal.
      const again = await ask(4800);
      expect(await own()).toMatchObject({
        pendingRate: { amountMinor: 4800 },
        declinedRate: null,
      });
      await pricing.approve('staff', ids.org, again.id, 'Agreed');

      const notices = await tx.$queryRaw<Array<{ verb: string; to: string[] }>>`
        select payload ->> 'verb' as verb, payload -> 'recipientProfileIds' as "to"
          from public.event_outbox
         where org_id = ${ids.org}::uuid and payload ->> 'verb' like 'billing.tutor_rate.%'
         order by 1`;
      expect(notices).toEqual([
        { verb: 'billing.tutor_rate.approved', to: [ids.tutor] },
        { verb: 'billing.tutor_rate.declined', to: [ids.tutor] },
      ]);
    }));

  it('previews a tutor’s rate for staff, and gives a paused family notice of a staff override (#369)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const now = new Date('2037-12-20T12:00:00.000Z');
      jest.useFakeTimers({
        now,
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'clearImmediate',
          'nextTick',
          'queueMicrotask',
          'performance',
          'hrtime',
        ],
      });
      await familyChanges(tx, ids, scoped, service, now);
      await tx.$executeRaw`insert into public.org_billing_settings
          (org_id, effective_from, currency, billing_timezone, rate_change_notice_days, created_by_account_id)
        values (${ids.org}::uuid, '2037-12-01', 'USD', 'UTC', 30, ${ids.staff}::uuid)`;
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const pricing = new BillingPricingService(scoped);
      const weekly = [0, 7, 14, 21].map((days) => minutesAfter(FIRST, days * 24 * 60));
      pricing.listOccurrences = async (_org, _schedules, from, to) =>
        weekly
          .filter((key) => key >= from && key < to)
          .map((key) => ({
            scheduleId: ids.schedule,
            occurrenceKey: key,
            startAt: key,
            endAt: minutesAfter(key, 60),
          }));

      const asked = await tx.tutoringPricingSetting.create({
        data: {
          orgId: ids.org,
          kind: 'tutor_classroom_rate',
          classroomId: ids.classroom,
          tutorProfileId: ids.tutor,
          currency: 'USD',
          amount: 5000,
          effectiveFrom: new Date('2038-01-01T00:00:00.000Z'),
          createdAt: now,
        },
      });
      await expect(pricing.previewApproval('staff', ids.org, asked.id)).resolves.toEqual({
        currency: 'USD',
        requestedFrom: '2038-01-01',
        change: {
          effectiveFrom: '2038-01-19',
          noticeDays: 30,
          before: { familyMinor: 4500, tutorPayMinor: 4000, marginMinor: 500 },
          after: { familyMinor: 5500, tutorPayMinor: 5000, marginMinor: 500 },
          firstLessonAt: '2038-01-19T17:00:00.000Z',
          billingTimezone: 'UTC',
          blockedBy: null,
        },
      });
      // Looking changes nothing.
      expect(
        await tx.tutoringPricingSetting.findUniqueOrThrow({ where: { id: asked.id } }),
      ).toMatchObject({ approvedAt: null });

      // A paused family comes back to the new price, so they get notice as well.
      await tx.$executeRaw`update public.tutoring_enrollments set status = 'paused'
        where id = ${ids.enrollment}::uuid`;
      await expect(
        pricing.publishClassroomPrices('staff', ids.org, ids.classroom, {
          tutorPay: { currency: 'USD', amountMinor: 6000 },
          effectiveFrom: '2037-12-28',
          reason: 'Agreed by phone',
        }),
      ).resolves.toMatchObject({ effectiveFrom: '2038-01-19', noticeDays: 30 });
      const notices = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
        select payload from public.event_outbox
         where org_id = ${ids.org}::uuid
           and payload ->> 'verb' = 'billing.classroom.price_changed'`;
      expect(notices.map((row) => row.payload)).toEqual([
        expect.objectContaining({
          familyId: ids.family,
          previousAmountMinor: 4500,
          amountMinor: 6500,
          effectiveFrom: '2038-01-19',
        }),
      ]);
    }));

  it('charges a pay-after family nothing for the introductory lesson and pays the tutor in full (#368)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.$executeRaw`update public.tutoring_enrollments
        set quote = jsonb_set(quote, '{pricing,0,snapshot}', (quote #> '{pricing,0,snapshot}')
              || '{"discountMinor":4500,"familySubtotalMinor":0,"taxMinor":0}'::jsonb)
        where id = ${ids.enrollment}::uuid`;
      await tx.tutoringPaymentOptionChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          effectiveFrom: new Date('2038-01-01T00:00:00Z'),
          reason: 'Spec',
          actorAccountId: ids.staff,
          operationKey: 'switch-pay-after',
          payingGuardianAccountId: ids.staff,
          acceptedTermsVersion: 'terms-1',
        },
      });
      for (const key of [FIRST, SECOND])
        await completion(
          tx,
          ids,
          ids.tutor,
          'educator',
          key,
          'auto_confirmed',
          minutesAfter(key, 65),
        );
      await service.sweep(minutesAfter(SECOND, 120));
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      expect(charges).toEqual([
        expect.objectContaining({
          paymentOption: 'pay_after',
          familyPriceMinor: 0n,
          tutorPayMinor: 4000n,
          discountMinor: 4500n,
          owedMinor: 0n,
        }),
        expect.objectContaining({
          paymentOption: 'pay_after',
          familyPriceMinor: 4500n,
          tutorPayMinor: 4000n,
          discountMinor: 0n,
        }),
      ]);
    }));

  const ALLOWANCE = {
    // Both January lessons are inside the cutoff.
    cancellationCutoffHours: 336,
    lateCancelAllowancePerMonth: 1,
    lateCancelMakeUpDays: 14,
    lateCancelTutorShareBps: 5000,
    newClassNoticeDays: 0,
  };
  const lessonsAt =
    (schedule: string, gone: ReadonlySet<number> = new Set()) =>
    async () =>
      [FIRST, SECOND]
        .filter((key) => !gone.has(key.getTime()))
        .map((key) => ({
          scheduleId: schedule,
          occurrenceKey: key,
          startAt: key,
          endAt: minutesAfter(key, 60),
        }));

  it('forgives one late cancellation a month, pays the tutor a share, and pays the rest for the make-up (#370)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      await fundLesson(tx, ids, SECOND);
      const now = minutesAfter(FIRST, -120);
      const { authId, changes } = await familyChanges(tx, ids, scoped, service, now);
      changes.listOccurrences = lessonsAt(ids.schedule, cancelledKeys);
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(ALLOWANCE)}::jsonb
        where id = ${ids.enrollment}::uuid`;
      const scope = [authId, ids.org, ids.family, ids.enrollment] as const;

      await expect(
        changes.previewSkip(...scope, FIRST.toISOString()),
      ).resolves.toMatchObject({
        cancellation: 'family_late',
        billable: false,
        coveredByAllowance: true,
        makeUpBy: '2038-01-19',
        estimatedCreditReturnMinor: 4500,
      });
      const skipped = await changes.confirmSkip(...scope, {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'allowance-skip-1',
        expectedBillable: false,
      });
      expect(skipped).toMatchObject({ billable: false, creditReturnedMinor: 4500 });
      cancelledKeys.add(FIRST.getTime());

      // The month's allowance is used: the next late cancellation is charged.
      await expect(
        changes.confirmSkip(...scope, {
          occurrenceKey: SECOND.toISOString(),
          operationKey: 'allowance-skip-2',
          expectedBillable: false,
        }),
      ).rejects.toThrow('The cancellation terms changed');
      await expect(
        changes.previewSkip(...scope, SECOND.toISOString()),
      ).resolves.toMatchObject({ billable: true, coveredByAllowance: false });

      const earnings = () =>
        readEarningFacts(
          tx,
          {
            orgId: ids.org,
            fromMonth: '2038-01',
            toMonth: '2038-01',
            tutorProfileId: ids.tutor,
            timezone: 'UTC',
            now,
          },
          async () => [],
        );
      expect((await earnings()).lateCancels).toEqual([
        expect.objectContaining({
          tutorProfileId: ids.tutor,
          payMinor: 2000,
          earnedOn: '2038-01-05',
        }),
      ]);

      // The family rebooks it inside the window, on the same credit.
      await expect(changes.listFamilyMakeUps(...scope)).resolves.toEqual([
        expect.objectContaining({
          occurrenceKey: FIRST.toISOString(),
          makeUpBy: '2038-01-19',
        }),
      ]);
      await tx.$executeRaw`update public.profiles set timezone = 'UTC' where id = ${ids.tutor}::uuid`;
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.tutorAccount}::uuid`;
      await tx.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, array['one-one'], '{"Wed":[17]}'::jsonb)`;
      jest
        .spyOn(supabaseService, 'createSupabaseServiceClient')
        .mockReturnValue({} as never);
      const options = await changes.listFamilyRescheduleOptions(
        ...scope,
        FIRST.toISOString(),
      );
      expect(options.map((option) => option.startAt)).toEqual([
        '2038-01-06T17:00:00.000Z',
        '2038-01-13T17:00:00.000Z',
      ]);
      const makeUpAt = new Date('2038-01-06T17:00:00.000Z');
      // Taken after the original lesson time: the calendar trigger says nothing
      // then (here triggers are off), so the service itself tells the members.
      const bookedAt = minutesAfter(FIRST, 120);
      changes.now = () => bookedAt;
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || '{"familyMoveNoticeHours":1}'::jsonb
        where id = ${ids.enrollment}::uuid`;
      await tx.$executeRaw`set local session_replication_role = replica`;
      await expect(
        changes.confirmFamilyReschedule(...scope, {
          occurrenceKey: FIRST.toISOString(),
          startAt: makeUpAt.toISOString(),
          operationKey: 'allowance-make-up',
        }),
      ).resolves.toMatchObject({ kind: 'makeup', reservedAgainMinor: 4500 });
      await tx.$executeRaw`set local session_replication_role = origin`;
      expect(await calendarNotices(tx, ids, 'session_reschedule')).toEqual([
        expect.objectContaining({ startAt: makeUpAt.toISOString() }),
      ]);
      const exceptions = await tx.$queryRaw<unknown[]>`
        select 1 from public.class_schedule_recurrence_exceptions where org_id = ${ids.org}::uuid`;
      expect(exceptions).toEqual([]);
      await expect(changes.listFamilyMakeUps(...scope)).resolves.toEqual([]);

      // Taught: the family pays the usual price and the tutor gets the other half.
      service.useOccurrenceLookup(async () => ({
        startAt: makeUpAt,
        endAt: minutesAfter(makeUpAt, 60),
      }));
      await tx.classSessionCompletion.create({
        data: {
          orgId: ids.org,
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          profileId: ids.tutor,
          role: 'educator',
          sessionEndAt: minutesAfter(makeUpAt, 60),
          status: 'confirmed',
          resolvedAt: minutesAfter(makeUpAt, 60),
          verifiedMinutes: 60,
          expiresAt: minutesAfter(makeUpAt, 24 * 60),
        },
      });
      await service.evaluate(
        {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
        },
        minutesAfter(makeUpAt, 90),
      );
      const charge = await tx.lessonCharge.findFirstOrThrow({
        where: { orgId: ids.org, occurrenceKey: FIRST },
        orderBy: { version: 'desc' },
      });
      expect(charge).toMatchObject({
        outcome: 'billable',
        familyPriceMinor: 4500n,
        tutorPayMinor: 2000n,
        marginMinor: 2500n,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({ recognized: 4500 });

      // The margin report shows the share as the academy's cost.
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const report = await new TutorEarningsService(scoped).marginReport(
        'staff',
        ids.org,
        '2038-01',
        'tutor',
      );
      expect(report.rows).toEqual([
        expect.objectContaining({
          groupId: ids.tutor,
          marginMinor: 2500,
          lateCancelCostMinor: 2000,
          netMarginMinor: 500,
        }),
      ]);
    }));

  it('keeps a late-cancel share in the currency the tutor is paid in (ADR-026)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      await fundLesson(tx, ids, FIRST);
      const now = minutesAfter(FIRST, -120);
      const { authId, changes } = await familyChanges(tx, ids, scoped, service, now);
      changes.listOccurrences = lessonsAt(ids.schedule, new Set());
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(ALLOWANCE)}::jsonb
        where id = ${ids.enrollment}::uuid`;
      // The tutor is paid LKR 2,000 an hour; families pay $45; today's feed is 320 LKR per USD.
      await tx.$executeRaw`insert into public.tutor_pay_currencies (org_id, tutor_profile_id, currency, effective_month, reason, created_by_account_id)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, 'LKR', '2038-01-01', 'Paid in Sri Lanka', ${ids.staff}::uuid)`;
      await tx.$executeRaw`insert into public.tutoring_pricing_settings
          (org_id, subject_id, tutor_profile_id, kind, currency, effective_from, amount, approved_at)
        values (${ids.org}::uuid, ${ids.subject}::uuid, ${ids.tutor}::uuid, 'tutor_rate', 'LKR', '2037-12-01', 200000, now())`;
      await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, tutor_profile_id, subject_id, kind, currency, effective_from, amount)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, ${ids.subject}::uuid, 'tutor_subject_family_price', 'USD', '2037-12-01', 4500)`;
      await tx.$executeRaw`insert into public.fx_rates (base_currency, rates, source, rates_as_of)
        values ('USD', '{"LKR": 320}'::jsonb, 'spec', now())
        on conflict (base_currency) do update set rates = excluded.rates, rates_as_of = excluded.rates_as_of`;

      await changes.confirmSkip(authId, ids.org, ids.family, ids.enrollment, {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'lkr-allowance-skip',
        expectedBillable: false,
      });
      expect(
        await tx.tutoringLessonChange.findFirstOrThrow({
          where: { orgId: ids.org, allowanceMonth: { not: null } },
          select: {
            tutorShareCurrency: true,
            tutorShareMinor: true,
            tutorSharePayCurrency: true,
            tutorShareLocalMinor: true,
          },
        }),
      ).toEqual({
        tutorShareCurrency: 'USD',
        tutorShareMinor: 313n,
        tutorSharePayCurrency: 'LKR',
        tutorShareLocalMinor: 100_000n,
      });
      const facts = await readEarningFacts(
        tx,
        {
          orgId: ids.org,
          fromMonth: '2038-01',
          toMonth: '2038-01',
          tutorProfileId: ids.tutor,
          timezone: 'UTC',
          now,
        },
        async () => [],
      );
      expect(facts.lateCancels).toEqual([
        expect.objectContaining({
          currency: 'LKR',
          payMinor: 100_000,
          billingCurrency: 'USD',
          payBillingMinor: 313,
        }),
      ]);
    }));

  it('asks again before a skip uses the allowance the family was not told about (#370)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const now = minutesAfter(FIRST, -120);
      const { authId, changes } = await familyChanges(tx, ids, scoped, service, now);
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(ALLOWANCE)}::jsonb
        where id = ${ids.enrollment}::uuid`;
      const skip = (expectedUsesAllowance: boolean) =>
        changes.confirmSkip(authId, ids.org, ids.family, ids.enrollment, {
          occurrenceKey: FIRST.toISOString(),
          operationKey: 'allowance-unseen',
          expectedBillable: false,
          expectedUsesAllowance,
        });
      // Reviewed before the cutoff, confirmed after it: free both times, but
      // now it would spend the month's one free late cancellation.
      await expect(skip(false)).rejects.toThrow('The cancellation terms changed');
      expect(await tx.tutoringLessonChange.count({ where: { orgId: ids.org } })).toBe(0);
      await expect(skip(true)).resolves.toMatchObject({ billable: false });
    }));

  it('lets a forgiven lesson lapse with no charge when the make-up is not taken (#370)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      await fundLesson(tx, ids, FIRST);
      const now = minutesAfter(FIRST, -120);
      const { authId, changes } = await familyChanges(tx, ids, scoped, service, now);
      changes.listOccurrences = lessonsAt(ids.schedule, cancelledKeys);
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(ALLOWANCE)}::jsonb
        where id = ${ids.enrollment}::uuid`;
      const scope = [authId, ids.org, ids.family, ids.enrollment] as const;
      await changes.confirmSkip(...scope, {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'allowance-lapse',
        expectedBillable: false,
      });
      cancelledKeys.add(FIRST.getTime());
      const later = new Date('2038-01-25T12:00:00.000Z');
      changes.now = () => later;
      await expect(changes.listFamilyMakeUps(...scope)).resolves.toEqual([]);
      await service.sweep(later);
      const charges = await tx.lessonCharge.findMany({ where: { orgId: ids.org } });
      expect(charges.map((row) => row.outcome)).toEqual(['not_billable']);
    }));

  it('counts a late move when the tutor’s terms say so, and never pays the tutor more than the lesson (ADR-020)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      await fundLesson(tx, ids, SECOND);
      const now = minutesAfter(FIRST, -120);
      const { authId, changes } = await familyChanges(tx, ids, scoped, service, now);
      changes.listOccurrences = lessonsAt(ids.schedule, cancelledKeys);
      const terms = {
        ...ALLOWANCE,
        lateCancelAllowancePerMonth: 2,
        lateCancelTutorShareBps: 7000,
        lateMovesCount: true,
        familyMoveNoticeHours: 24,
      };
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(terms)}::jsonb
        where id = ${ids.enrollment}::uuid`;
      await tx.$executeRaw`update public.profiles set timezone = 'UTC' where id = ${ids.tutor}::uuid`;
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.tutorAccount}::uuid`;
      await tx.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, array['one-one'], '{"Wed":[17]}'::jsonb)`;
      jest
        .spyOn(supabaseService, 'createSupabaseServiceClient')
        .mockReturnValue({} as never);
      const scope = [authId, ids.org, ids.family, ids.enrollment] as const;

      await expect(
        changes.previewFamilyMove(...scope, FIRST.toISOString()),
      ).resolves.toMatchObject({ allowed: true, usesAllowance: true });
      const move = {
        occurrenceKey: FIRST.toISOString(),
        startAt: '2038-01-06T17:00:00.000Z',
        operationKey: 'late-move-1',
      };
      // A client that did not tell the family cannot use their allowance.
      await expect(changes.confirmFamilyReschedule(...scope, move)).rejects.toThrow(
        'The terms for moving changed',
      );
      await changes.confirmFamilyReschedule(...scope, {
        ...move,
        expectedUsesAllowance: true,
      });
      const shares = () =>
        tx.tutoringLessonChange.findMany({
          where: { orgId: ids.org, allowanceMonth: { not: null } },
          orderBy: { allowanceNumber: 'asc' },
          select: { kind: true, tutorShareMinor: true, makeUpBy: true },
        });
      expect(await shares()).toEqual([
        { kind: 'makeup', tutorShareMinor: 2800n, makeUpBy: null },
      ]);
      // The credit stays on the moved lesson, and nothing extra is charged.
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_reserved: 9000,
        recognized: 0,
      });

      // Then it is cancelled late as well: only the rest of the pay is left.
      const movedStart = new Date(move.startAt);
      changes.listOccurrences = async () => [
        {
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          startAt: movedStart,
          endAt: minutesAfter(movedStart, 60),
        },
        ...(await lessonsAt(ids.schedule, new Set([FIRST.getTime()]))()),
      ];
      await changes.confirmSkip(...scope, {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'late-move-cancelled',
        expectedBillable: false,
      });
      expect(await shares()).toEqual([
        { kind: 'makeup', tutorShareMinor: 2800n, makeUpBy: null },
        { kind: 'cancellation', tutorShareMinor: 1200n, makeUpBy: null },
      ]);
      // The members hear about the time it had been moved to, not the old one.
      expect(await calendarNotices(tx, ids, 'session_cancel')).toEqual([
        expect.objectContaining({ startAt: movedStart.toISOString() }),
      ]);

      // Both are used, so the next late move is refused and changes nothing.
      await expect(
        changes.previewFamilyMove(...scope, SECOND.toISOString()),
      ).resolves.toMatchObject({ allowed: false, usesAllowance: false });
      await expect(
        changes.confirmFamilyReschedule(...scope, {
          occurrenceKey: SECOND.toISOString(),
          startAt: '2038-01-13T17:00:00.000Z',
          operationKey: 'late-move-2',
        }),
      ).rejects.toThrow('It’s too late to move this lesson');
    }));

  it('puts a tutor’s cancellation terms in force only once staff approve them (ADR-020)', () =>
    inRollback(async (_service, tx, ids, scoped) => {
      const tutorUser = randomUUID();
      await tx.$executeRaw`insert into auth.users (id) values (${tutorUser}::uuid)`;
      await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorUser}::uuid, status = 'active'
        where id = ${ids.tutorAccount}::uuid`;
      const approver = randomUUID();
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.staff}::uuid`;
      await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
        values (${approver}::uuid, ${ids.org}::uuid, ${ids.staff}::uuid, 'staff')`;
      await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
        values (${ids.org}::uuid, ${ids.staff}::uuid, 'owner')`;
      const staff = jest
        .spyOn(billingStaff, 'requireBillingStaff')
        .mockResolvedValue(ids.staff);
      const terms = new TutorCancellationTermsService(scoped);
      const ask = { lateCancelAllowancePerMonth: 1, lateMovesCount: true };
      const inForce = () =>
        readApprovedCancellationTerms(tx, { orgId: ids.org, tutorProfileId: ids.tutor });

      await terms.submit(tutorUser, ids.org, {
        lateCancelAllowancePerMonth: 5,
        lateMovesCount: false,
      });
      const [replaced] = await terms.listPending('staff', ids.org);
      await terms.submit(tutorUser, ids.org, ask);
      const pending = await terms.listPending('staff', ids.org);
      expect(pending).toEqual([expect.objectContaining({ ...ask, current: null })]);
      expect(await inForce()).toBeNull();
      // Staff had the older request open: it can no longer be approved.
      await expect(
        terms.decide('staff', ids.org, replaced!.id, {
          decision: 'approved',
          reason: 'ok',
        }),
      ).rejects.toThrow('already decided');

      await terms.decide('staff', ids.org, pending[0]!.id, {
        decision: 'approved',
        reason: 'Fair',
      });
      expect(staff).toHaveBeenLastCalledWith('staff', ids.org, 'billing.close');
      expect(await inForce()).toEqual(ask);

      // A declined request leaves the approved terms in force and says why.
      await terms.submit(tutorUser, ids.org, {
        lateCancelAllowancePerMonth: 10,
        lateMovesCount: false,
      });
      const [next] = await terms.listPending('staff', ids.org);
      await terms.decide('staff', ids.org, next!.id, {
        decision: 'declined',
        reason: 'Too many',
      });
      expect(await inForce()).toEqual(ask);
      await expect(terms.own(tutorUser, ids.org)).resolves.toMatchObject({
        approved: ask,
        pending: null,
        declined: { lateCancelAllowancePerMonth: 10, reason: 'Too many' },
      });

      const notices = await tx.$queryRaw<Array<{ verb: string; to: string[] }>>`
        select payload ->> 'verb' as verb, payload -> 'recipientProfileIds' as "to"
          from public.event_outbox
         where org_id = ${ids.org}::uuid
           and payload ->> 'verb' like 'billing.cancellation_terms.%'
         order by 1`;
      expect(notices).toEqual([
        { verb: 'billing.cancellation_terms.approved', to: [ids.tutor] },
        { verb: 'billing.cancellation_terms.declined', to: [ids.tutor] },
        { verb: 'billing.cancellation_terms.submitted', to: [approver] },
        { verb: 'billing.cancellation_terms.submitted', to: [approver] },
        { verb: 'billing.cancellation_terms.submitted', to: [approver] },
      ]);
    }));

  it('gives the last allowance to only one of two cancellations made at the same time (#370)', async () => {
    const now = minutesAfter(FIRST, -120);
    const charges = new LessonChargesService(prisma as unknown as PrismaService);
    charges.useOccurrenceLookup(async () => null);
    // Committed, so the two requests run on separate connections.
    const { ids, authId, changes } = await prisma.$transaction(async (tx) => {
      const seeded = await seed(tx);
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || ${JSON.stringify(ALLOWANCE)}::jsonb
        where id = ${seeded.enrollment}::uuid`;
      const family = await familyChanges(
        tx,
        seeded,
        prisma as unknown as PrismaService,
        charges,
        now,
      );
      return { ids: seeded, ...family };
    });
    try {
      changes.listOccurrences = lessonsAt(ids.schedule);
      // Billing sweeps cover every organization, so these committed lessons are
      // kept from ever being due to specs running at the same time.
      jest.spyOn(charges, 'evaluate').mockResolvedValue(null);
      jest
        .spyOn(
          changes as unknown as {
            markForBilling: (
              tx: Prisma.TransactionClient,
              orgId: string,
              enrollmentId: string,
              scheduleId: string,
              occurrenceKey: Date,
            ) => Promise<void>;
          },
          'markForBilling',
        )
        .mockImplementation(async (tx, orgId, enrollmentId, scheduleId, key) => {
          await tx.$executeRaw`insert into public.lesson_billing_states
            (org_id, enrollment_id, occurrence_key, schedule_id, status, next_check_at)
            values (${orgId}::uuid, ${enrollmentId}::uuid, ${key}::timestamptz,
                    ${scheduleId}::uuid, 'waiting', '2100-01-01')`;
        });
      const results = await Promise.allSettled(
        [FIRST, SECOND].map((key, index) =>
          changes.confirmSkip(authId, ids.org, ids.family, ids.enrollment, {
            occurrenceKey: key.toISOString(),
            operationKey: `allowance-race-${index}`,
            expectedBillable: false,
          }),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      const refused = results.find((result) => result.status === 'rejected');
      expect(String((refused as PromiseRejectedResult).reason)).toContain(
        'The cancellation terms changed',
      );
      expect(
        await prisma.tutoringLessonChange.count({
          where: { orgId: ids.org, allowanceMonth: { not: null } },
        }),
      ).toBe(1);
    } finally {
      // Billing history is append-only, so this fixture's rows go with triggers off.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`set local session_replication_role = replica`;
        const tables = await tx.$queryRaw<Array<{ name: string }>>`
          select quote_ident(columns.table_name) as name
            from information_schema.columns columns
            join information_schema.tables tables using (table_schema, table_name)
           where columns.table_schema = 'public' and columns.column_name = 'org_id'
             and tables.table_type = 'BASE TABLE'`;
        for (const { name } of tables)
          await tx.$executeRawUnsafe(
            `delete from public.${name} where org_id = $1::uuid`,
            ids.org,
          );
        await tx.$executeRaw`delete from public.orgs where id = ${ids.org}::uuid`;
        await tx.$executeRaw`delete from auth.users where id = ${authId}::uuid`;
      });
    }
  }, 30_000);

  it('releases the credit of a tutor-cancelled lesson without any refund, and charges a late family cancellation from its reservation', () =>
    inRollback(async (service, tx, ids, scoped) => {
      await familyChanges(tx, ids, scoped, service, minutesAfter(FIRST, -2880));
      const account = await fundLesson(tx, ids, FIRST);
      await fundLesson(tx, ids, SECOND);
      await cancel(tx, ids, FIRST, 'tutor', minutesAfter(FIRST, -60 * 48));
      await cancel(tx, ids, SECOND, 'family_late', minutesAfter(SECOND, -60));

      await expect(service.sweep(minutesAfter(SECOND, 120))).resolves.toEqual({
        due: 2,
        changed: 2,
        failed: 0,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
        recognized: 4500,
      });
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      expect(charges.map((row) => [row.outcome, Number(row.creditUsedMinor)])).toEqual([
        ['not_billable', 0],
        ['billable', 4500],
      ]);
      const notices = await tx.$queryRaw<Array<{ payload: unknown }>>`
        select payload from public.event_outbox
        where org_id = ${ids.org}::uuid and payload ->> 'verb' = 'billing.lesson.credit_returned'
      `;
      expect(notices).toEqual([
        {
          payload: expect.objectContaining({ familyId: ids.family, amountMinor: 4500 }),
        },
      ]);
      // No refund was asked of Stripe: the credit is simply available again.
      expect(await tx.creditRefundRequest.count({ where: { orgId: ids.org } })).toBe(0);
    }));

  it('returns an on-time family skip reservation to available credit exactly once', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      const skippedAt = minutesAfter(FIRST, -60 * 48);
      const { authId, recurrence, changes, analytics } = await familyChanges(
        tx,
        ids,
        scoped,
        service,
        skippedAt,
      );
      // Home and the calendar open the classroom from this (ADR-041).
      const channel = randomUUID();
      await tx.$executeRaw`insert into public.channels (id, org_id, kind, topic, visibility, purpose)
        values (${channel}::uuid, ${ids.org}::uuid, 'channel', 'Algebra', 'private', 'learning-space')`;
      await tx.$executeRaw`insert into public.learning_space_channels (org_id, learning_space_id, channel_id, is_primary)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, ${channel}::uuid, true)`;
      const mine = await changes.listMyLessons(authId, ids.org);
      expect(mine.lessons[0]).toMatchObject({
        role: 'family',
        occurrenceKey: FIRST.toISOString(),
        classroomChannelId: channel,
      });
      const input = {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'guardian-skip-test',
        expectedBillable: false,
        reason: '  Family trip ',
      };
      const result = await changes.confirmSkip(
        authId,
        ids.org,
        ids.family,
        ids.enrollment,
        input,
      );
      expect(result.cancellation).toBe('family_on_time');
      expect(result.creditReturnedMinor).toBe(4500);
      expect(
        // A retry is the same cancellation, even with the reason edited in between.
        await changes.confirmSkip(authId, ids.org, ids.family, ids.enrollment, {
          ...input,
          reason: undefined,
        }),
      ).toMatchObject({ changeId: result.changeId });
      const exceptions = await tx.$queryRaw<
        Array<{ occurrence_key: Date; reason: string }>
      >`
        select occurrence_key, reason from public.class_schedule_recurrence_exceptions
        where recurrence_id = ${recurrence}::uuid
      `;
      expect(exceptions).toEqual([{ occurrence_key: FIRST, reason: 'Family trip' }]);
      expect(
        await billingAudit(tx).findMany({
          where: { orgId: ids.org, action: 'lesson_cancelled' },
          select: { actorKind: true, actorId: true },
        }),
      ).toEqual([{ actorKind: 'guardian', actorId: ids.staff }]);
      expect(await calendarNotices(tx, ids, 'session_cancel')).toHaveLength(1);
      // The retry is not counted again.
      expect(analytics.captureForUser.mock.calls).toEqual([
        [
          authId,
          'booking lesson cancelled',
          expect.objectContaining({ by: 'family', cancellation: 'family_on_time' }),
        ],
      ]);
      const notices = await tx.$queryRaw<Array<{ payload: unknown }>>`
        select payload from public.event_outbox
        where org_id = ${ids.org}::uuid and payload ->> 'verb' = 'billing.lesson.credit_returned'
      `;
      expect(notices).toEqual([
        {
          payload: expect.objectContaining({
            familyId: ids.family,
            amountMinor: 4500,
            currency: 'USD',
          }),
        },
      ]);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
        recognized: 0,
      });
      expect(await tx.creditRefundRequest.count({ where: { orgId: ids.org } })).toBe(0);
    }));

  it('returns the credit of a late family cancellation after any move by the tutor', () =>
    inRollback(async (service, tx, ids, scoped) => {
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot
          || '{"cancellationCutoffHours":24,"lateCancellationBillable":true,"lateCancelAllowancePerMonth":1}'::jsonb
        where id = ${ids.enrollment}::uuid`;
      const account = await fundLesson(tx, ids, FIRST);
      const movedTo = minutesAfter(FIRST, 60 * 30);
      const { authId, changes } = await familyChanges(
        tx,
        ids,
        scoped,
        service,
        minutesAfter(movedTo, -60),
      );
      changes.listOccurrences = async () => [
        {
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          startAt: movedTo,
          endAt: minutesAfter(movedTo, 60),
        },
      ];
      const scope = [authId, ids.org, ids.family, ids.enrollment] as const;
      // An hour before, the usual terms would use the month's free late cancellation.
      await expect(
        changes.previewSkip(...scope, FIRST.toISOString()),
      ).resolves.toMatchObject({ cancellation: 'family_late', coveredByAllowance: true });
      await tx.tutoringLessonChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          kind: 'makeup',
          movedBy: 'tutor',
          scheduledStartAt: FIRST,
          scheduledEndAt: minutesAfter(FIRST, 60),
          replacementStartAt: movedTo,
          replacementEndAt: minutesAfter(movedTo, 60),
          reason: 'Spec tutor move',
          actorAccountId: ids.staff,
          operationKey: 'tutor-move-1',
          // Before the cancellation, which the database dates with the real clock.
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
      });
      await expect(
        changes.previewSkip(...scope, FIRST.toISOString()),
      ).resolves.toMatchObject({
        billable: false,
        coveredByAllowance: false,
        freeAfterTutorMove: true,
        estimatedCreditReturnMinor: 4500,
      });
      const skipped = await changes.confirmSkip(...scope, {
        occurrenceKey: FIRST.toISOString(),
        operationKey: 'skip-after-tutor-move',
        expectedBillable: false,
        expectedUsesAllowance: false,
      });
      expect(skipped).toMatchObject({
        cancellation: 'family_on_time',
        billable: false,
        creditReturnedMinor: 4500,
      });
      expect(
        await tx.tutoringLessonChange.count({
          where: { enrollmentId: ids.enrollment, allowanceMonth: { not: null } },
        }),
      ).toBe(0);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
        recognized: 0,
      });
    }));

  it('lets the family answer a tutor’s move once, on the same credit, and announces both moves', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      const { authId, recurrence, changes } = await familyChanges(
        tx,
        ids,
        scoped,
        service,
        minutesAfter(FIRST, -60 * 48),
      );
      const tutorAuth = randomUUID();
      await tx.$executeRaw`insert into auth.users (id) values (${tutorAuth}::uuid)`;
      await tx.$executeRaw`update public.accounts set auth_user_id = ${tutorAuth}::uuid, status = 'active'
        where id = ${ids.tutorAccount}::uuid`;
      await tx.$executeRaw`update public.profiles set timezone = 'UTC' where id = ${ids.tutor}::uuid`;
      await tx.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, array['one-one'], '{"Tue":[17],"Wed":[17]}'::jsonb)`;
      jest
        .spyOn(supabaseService, 'createSupabaseServiceClient')
        .mockReturnValue({} as never);
      // The lesson is wherever its override on the calendar says.
      const overrides = () => tx.$queryRaw<Array<{ id: string; startAt: string }>>`
        select id, patch ->> 'startAt' as "startAt"
          from public.class_schedule_recurrence_overrides
         where recurrence_id = ${recurrence}::uuid`;
      changes.listOccurrences = async () => {
        const [override] = await overrides();
        const startAt = override ? new Date(override.startAt) : FIRST;
        return [
          {
            scheduleId: ids.schedule,
            occurrenceKey: FIRST,
            startAt,
            endAt: minutesAfter(startAt, 60),
          },
        ];
      };
      const occurrenceKey = FIRST.toISOString();
      const tutorMove = (startAt: Date, operationKey: string) =>
        changes.confirmTutorReschedule(tutorAuth, ids.org, ids.enrollment, {
          occurrenceKey,
          startAt: startAt.toISOString(),
          reason: 'Conference',
          operationKey,
          expectedOutsideAvailability: true,
        });
      await tutorMove(minutesAfter(FIRST, 90), 'tutor-move-1');
      const [first] = await overrides();
      await expect(tutorMove(minutesAfter(FIRST, 180), 'tutor-move-2')).rejects.toThrow(
        'already been moved once',
      );

      const family = [authId, ids.org, ids.family, ids.enrollment] as const;
      const options = (
        await changes.listFamilyRescheduleOptions(...family, occurrenceKey)
      ).map((option) => option.startAt);
      expect(options).not.toContain(occurrenceKey);
      const picked = minutesAfter(FIRST, 24 * 60);
      expect(options).toContain(picked.toISOString());
      await changes.confirmFamilyReschedule(...family, {
        occurrenceKey,
        startAt: picked.toISOString(),
        operationKey: 'family-answer-1',
      });
      await expect(
        changes.confirmFamilyReschedule(...family, {
          occurrenceKey,
          startAt: minutesAfter(picked, 7 * 24 * 60).toISOString(),
          operationKey: 'family-answer-2',
        }),
      ).rejects.toThrow('already has a make-up');

      const after = await overrides();
      expect(after).toEqual([{ id: expect.any(String), startAt: picked.toISOString() }]);
      const announced = await tx.$queryRaw<Array<{ id: string }>>`
        select source_id as id from public.event_outbox
         where org_id = ${ids.org}::uuid and event_kind = 'session_reschedule'`;
      expect(announced.map((event) => event.id).sort()).toEqual(
        [first!.id, after[0]!.id].sort(),
      );
      expect(
        await tx.tutoringLessonChange.findMany({
          where: { enrollmentId: ids.enrollment },
          select: { movedBy: true },
          orderBy: { createdAt: 'asc' },
        }),
      ).toEqual([{ movedBy: 'tutor' }, { movedBy: 'family' }]);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 4500,
      });
    }));

  it('keeps one move by the tutor and one by anyone else per lesson', () =>
    inRollback(async (_service, tx, ids) => {
      const move = (movedBy: string | null, key: string) => tx.$executeRaw`
        insert into public.tutoring_lesson_changes
          (org_id, enrollment_id, schedule_id, occurrence_key, kind, moved_by,
           scheduled_start_at, scheduled_end_at, replacement_start_at, replacement_end_at,
           reason, actor_account_id, operation_key)
        values (${ids.org}::uuid, ${ids.enrollment}::uuid, ${ids.schedule}::uuid, ${FIRST},
                'makeup', ${movedBy}, ${FIRST}, ${minutesAfter(FIRST, 60)},
                ${minutesAfter(FIRST, 120)}, ${minutesAfter(FIRST, 180)},
                'Spec move', ${ids.staff}::uuid, ${key})`;
      const refused = async (movedBy: string | null, key: string) => {
        await tx.$executeRaw`savepoint second_move`;
        await expect(move(movedBy, key)).rejects.toThrow();
        await tx.$executeRaw`rollback to savepoint second_move`;
      };
      await move('tutor', 'spec-move-tutor-1');
      await refused('tutor', 'spec-move-tutor-2');
      await move('family', 'spec-move-family-1');
      await refused('family', 'spec-move-family-2');
      await refused('staff', 'spec-move-staff-1');
      await refused(null, 'spec-move-older-1');
      await refused('nobody', 'spec-move-unknown');
    }));

  it('retains a moved lesson reservation and consumes it exactly once after teaching', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      const movedAt = minutesAfter(FIRST, -60 * 48);
      const replacement = minutesAfter(FIRST, 60 * 24);
      const { authId, recurrence, changes } = await familyChanges(
        tx,
        ids,
        scoped,
        service,
        movedAt,
      );
      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || '{"newClassNoticeDays":0}'::jsonb
        where id = ${ids.enrollment}::uuid`;
      await tx.$executeRaw`update public.profiles set timezone = 'UTC' where id = ${ids.tutor}::uuid`;
      await tx.$executeRaw`update public.accounts set status = 'active' where id = ${ids.tutorAccount}::uuid`;
      await tx.$executeRaw`insert into public.educator_availabilities (org_id, profile_id, class_types, availability)
        values (${ids.org}::uuid, ${ids.tutor}::uuid, array['one-one'], '{"Wed":[17]}'::jsonb)`;
      // This fixture has no participant-linked schedules, so PostgREST is not needed.
      // Closures and active booking claims are still read through the real transaction.
      jest
        .spyOn(supabaseService, 'createSupabaseServiceClient')
        .mockReturnValue({} as never);
      const closure = await tx.orgClosure.create({
        data: {
          orgId: ids.org,
          startsAt: replacement,
          endsAt: minutesAfter(replacement, 60),
          reason: 'Test closure',
          createdByAccountId: ids.staff,
        },
      });
      const input = {
        occurrenceKey: FIRST.toISOString(),
        startAt: replacement.toISOString(),
        operationKey: 'family-move:first',
      };
      await expect(
        changes.confirmFamilyReschedule(
          authId,
          ids.org,
          ids.family,
          ids.enrollment,
          input,
        ),
      ).rejects.toThrow('This replacement time is no longer available');
      await tx.orgClosure.update({
        where: { id: closure.id },
        data: { cancelledAt: movedAt },
      });
      await tx.$executeRaw`
        insert into public.booking_occurrence_claims
          (org_id, hold_id, tutor_profile_id, learner_profile_id, slot)
        values (${ids.org}::uuid, ${ids.hold}::uuid, ${ids.tutor}::uuid, ${ids.learner}::uuid,
                tstzrange(${replacement}, ${minutesAfter(replacement, 60)}, '[)'))
      `;
      await expect(
        changes.confirmFamilyReschedule(
          authId,
          ids.org,
          ids.family,
          ids.enrollment,
          input,
        ),
      ).rejects.toThrow('This replacement time is no longer available');
      await tx.$executeRaw`update public.booking_occurrence_claims set active = false where hold_id = ${ids.hold}::uuid`;
      const busySchedule = randomUUID();
      await tx.$executeRaw`
        insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind)
        values (${busySchedule}::uuid, ${ids.org}::uuid, 'Busy', ${replacement},
                ${minutesAfter(replacement, 60)}, 'private', 'class_session')
      `;
      const [busyRow] = await tx.$queryRaw<Array<Record<string, unknown>>>`
        select * from public.class_schedules where id = ${busySchedule}::uuid
      `;
      // Supply the row through the PostgREST boundary because the test transaction
      // intentionally keeps its fixtures invisible to other connections.
      const transport = {
        from: jest.fn((table: string) => {
          const query = {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            in: jest.fn().mockReturnThis(),
            is: jest.fn().mockReturnThis(),
            order: jest.fn().mockReturnThis(),
            returns: jest.fn().mockResolvedValue({
              data:
                table === 'class_schedules'
                  ? [
                      {
                        ...busyRow,
                        start_at: replacement.toISOString(),
                        end_at: minutesAfter(replacement, 60).toISOString(),
                      },
                    ]
                  : [],
            }),
          };
          return query;
        }),
      };
      jest
        .mocked(supabaseService.createSupabaseServiceClient)
        .mockReturnValue(transport as never);
      for (const [profile, role] of [
        [ids.tutor, 'educator'],
        [ids.learner, 'child'],
      ]) {
        const participant = randomUUID();
        await tx.$executeRaw`
          insert into public.class_schedule_participants (id, org_id, schedule_id, profile_id, role)
          values (${participant}::uuid, ${ids.org}::uuid, ${busySchedule}::uuid,
                  ${profile}::uuid, ${role}::public.class_schedule_participant_role)
        `;
        await expect(
          changes.confirmFamilyReschedule(
            authId,
            ids.org,
            ids.family,
            ids.enrollment,
            input,
          ),
        ).rejects.toThrow('This replacement time is no longer available');
        await tx.$executeRaw`update public.class_schedule_participants set deleted_at = now() where id = ${participant}::uuid`;
      }
      expect(transport.from).toHaveBeenCalledWith('class_schedules');
      expect(await tx.tutoringLessonChange.count({ where: { orgId: ids.org } })).toBe(0);
      const result = await changes.confirmFamilyReschedule(
        authId,
        ids.org,
        ids.family,
        ids.enrollment,
        input,
      );
      expect(
        await changes.confirmFamilyReschedule(
          authId,
          ids.org,
          ids.family,
          ids.enrollment,
          input,
        ),
      ).toMatchObject({ changeId: result.changeId });
      const overrides = await tx.$queryRaw<
        Array<{ occurrence_key: Date; patch: unknown }>
      >`
        select occurrence_key, patch from public.class_schedule_recurrence_overrides
        where recurrence_id = ${recurrence}::uuid
      `;
      expect(overrides).toEqual([
        {
          occurrence_key: FIRST,
          patch: expect.objectContaining({ startAt: replacement.toISOString() }),
        },
      ]);
      const scope = {
        orgId: ids.org,
        enrollmentId: ids.enrollment,
        scheduleId: ids.schedule,
        occurrenceKey: FIRST,
      };
      await service.evaluate(scope, movedAt);
      expect(
        await readLessonReservation(tx, { ...scope, billingAccountId: account.id }),
      ).toEqual({ paidMinor: 4500, promoMinor: 0 });
      const completedAt = minutesAfter(replacement, 120);
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', completedAt);
      const settledAt = minutesAfter(completedAt, 60);
      await service.evaluate(scope, settledAt);
      await service.evaluate(scope, settledAt);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 0,
        recognized: 4500,
      });
      expect(
        await tx.lessonCharge.count({
          where: { orgId: ids.org, occurrenceKey: FIRST, outcome: 'billable' },
        }),
      ).toBe(1);
    }));

  it('lets staff cancel a lesson and make it up once, on the same credit', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const account = await fundLesson(tx, ids, FIRST);
      const now = minutesAfter(FIRST, -60 * 48);
      await familyChanges(tx, ids, scoped, service, now);
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      jest
        .spyOn(supabaseService, 'createSupabaseServiceClient')
        .mockReturnValue({} as never);
      const schedules = {
        cancelScheduleSession: jest.fn(async () => void cancelledKeys.add(+FIRST)),
        rescheduleScheduleSession: jest.fn(async () => void cancelledKeys.clear()),
      };
      const analytics = { captureForUser: jest.fn() };
      const changes = new LessonChangesService(
        scoped,
        schedules as never,
        service,
        new BookingFunnel(analytics as never),
      );
      changes.now = () => now;
      changes.listOccurrences = async (...args) =>
        (await lessonsAt(ids.schedule, cancelledKeys)()).filter(
          (lesson) => lesson.occurrenceKey >= args[2] && lesson.occurrenceKey < args[3],
        );
      const cancelInput = {
        occurrenceKey: FIRST.toISOString(),
        cancelledBy: 'tutor' as const,
        reason: 'Tutor is ill',
        operationKey: 'staff-cancel-1',
      };
      const staffCancel = () =>
        changes.cancel('staff', 'token', ids.org, ids.enrollment, cancelInput);
      const cancelled = await staffCancel();
      expect(cancelled).toMatchObject({ cancellation: 'tutor', billable: false });
      await expect(staffCancel()).resolves.toMatchObject({
        changeId: cancelled.changeId,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
      });

      const makeUpAt = minutesAfter(FIRST, 24 * 60);
      const makeUp = (operationKey: string) =>
        changes.scheduleMakeUp('staff', 'token', ids.org, ids.enrollment, {
          occurrenceKey: FIRST.toISOString(),
          startAt: makeUpAt.toISOString(),
          endAt: minutesAfter(makeUpAt, 60).toISOString(),
          reason: 'Agreed with the family',
          operationKey,
        });
      await expect(makeUp('staff-makeup-1')).resolves.toMatchObject({
        kind: 'makeup',
        reservedAgainMinor: 4500,
      });
      await expect(makeUp('staff-makeup-2')).rejects.toThrow('already has a make-up');
      expect(schedules.rescheduleScheduleSession).toHaveBeenCalledTimes(1);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 0,
        paid_reserved: 4500,
      });
      expect(
        await billingAudit(tx).findMany({
          where: { orgId: ids.org, action: { startsWith: 'lesson_' } },
          select: { action: true, actorKind: true },
          orderBy: { action: 'asc' },
        }),
      ).toEqual(
        expect.arrayContaining([
          { action: 'lesson_cancelled', actorKind: 'staff' },
          { action: 'lesson_makeup_scheduled', actorKind: 'staff' },
        ]),
      );
      // Counted once each, so the share of lessons made up can be followed.
      expect(analytics.captureForUser.mock.calls).toEqual([
        [
          'staff',
          'booking lesson cancelled',
          {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            by: 'staff',
            cancellation: 'tutor',
            charged: false,
            usedAllowance: false,
          },
        ],
        [
          'staff',
          'booking lesson moved',
          {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            by: 'staff',
            makeUp: true,
            usedAllowance: false,
          },
        ],
      ]);
    }));

  it('cancels a group lesson for every student, on each family’s own credit (ADR-042 §4)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const second = await addClassmate(tx, ids);
      const accounts = [
        await fundLesson(tx, ids, FIRST),
        await fundLesson(tx, { ...ids, ...second }, FIRST),
      ];
      const now = minutesAfter(FIRST, -60 * 48);
      const { authId } = await familyChanges(tx, ids, scoped, service, now);
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const schedules = {
        cancelScheduleSession: jest.fn(async () => void cancelledKeys.add(+FIRST)),
      };
      const changes = new LessonChangesService(
        scoped,
        schedules as never,
        service,
        new BookingFunnel({ captureForUser: jest.fn() } as never),
      );
      changes.now = () => now;
      changes.listOccurrences = lessonsAt(ids.schedule, cancelledKeys);
      const input = {
        occurrenceKey: FIRST.toISOString(),
        reason: 'Tutor is ill',
        operationKey: 'group-cancel-1',
      };
      // One family can't cancel it, whether they ask themselves or through staff.
      await expect(
        changes.previewSkip(
          authId,
          ids.org,
          ids.family,
          ids.enrollment,
          input.occurrenceKey,
        ),
      ).rejects.toMatchObject({ status: 403 });
      const cancel = (cancelledBy: 'family' | 'tutor') =>
        changes.cancel('staff', 'token', ids.org, ids.enrollment, {
          ...input,
          cancelledBy,
        });
      await expect(cancel('family')).rejects.toMatchObject({ status: 400 });
      await cancel('tutor');

      expect(schedules.cancelScheduleSession).toHaveBeenCalledTimes(1);
      const recorded = await tx.tutoringLessonChange.findMany({
        where: { orgId: ids.org, occurrenceKey: FIRST },
        select: { enrollmentId: true, cancellation: true },
      });
      expect(recorded).toHaveLength(2);
      expect(recorded).toEqual(
        expect.arrayContaining([
          { enrollmentId: ids.enrollment, cancellation: 'tutor' },
          { enrollmentId: second.enrollment, cancellation: 'tutor' },
        ]),
      );
      for (const account of accounts)
        expect(await readBalances(tx, account.id)).toMatchObject({
          paid_available: 4500,
          paid_reserved: 0,
        });
    }));

  it('charges each family of a group lesson and pays the tutor once (ADR-042 §4)', () =>
    inRollback(async (_service, tx, ids) => {
      const second = await addClassmate(tx, ids);
      const priceAll = async () => {
        const snapshots: Array<{ tutorPayMinor: number; familySubtotalMinor: number }> =
          [];
        for (const [enrollmentId, learnerProfileId, index] of [
          [ids.enrollment, ids.learner, 0],
          [second.enrollment, second.learner, 1],
        ] as const) {
          const { snapshot } = await priceEnrolledLesson(tx.tutoringPricingSetting, {
            orgId: ids.org,
            currency: 'USD',
            subjectId: ids.subject,
            tutorProfileId: ids.tutor,
            classroomId: ids.classroom,
            pricedAt: new Date(Date.now() + 60_000),
            baseMinutes: 60,
            startAt: SECOND,
            billingDate: '2038-01-12',
            scheduledMinutes: 60,
            now: SECOND,
            student: await studentPricingOn(tx, {
              orgId: ids.org,
              classroomId: ids.classroom,
              enrollmentId,
              learnerProfileId,
              billingDate: '2038-01-12',
            }),
          });
          expect(snapshot.payShare).toEqual({ count: 2, index });
          snapshots.push(snapshot);
        }
        return {
          families: snapshots.map((row) => row.familySubtotalMinor),
          tutor: snapshots.map((row) => row.tutorPayMinor),
        };
      };
      // Priced by the academy's margin of 500: it goes on each student's share of the pay.
      expect(await priceAll()).toEqual({ families: [2500, 2500], tutor: [2000, 2000] });
      // A family price for the class is what each family pays, however the pay is split.
      await tx.$executeRaw`insert into public.tutoring_pricing_settings
          (org_id, classroom_id, kind, currency, effective_from, amount)
        values (${ids.org}::uuid, ${ids.classroom}::uuid, 'classroom_family_price', 'USD', '2037-12-01', 4500)`;
      expect(await priceAll()).toEqual({ families: [4500, 4500], tutor: [2000, 2000] });
    }));

  it('tells staff what cancelling a booked session means, and holds them to it', () =>
    inRollback(async (service, tx, ids, scoped) => {
      await fundLesson(tx, ids, FIRST);
      // An hour before: late, so the family would be charged.
      const { changes, recurrence } = await familyChanges(
        tx,
        ids,
        scoped,
        service,
        minutesAfter(FIRST, -60),
      );
      const permission = jest
        .spyOn(teamAccess, 'requireOrgPermissionOn')
        .mockResolvedValue({ permissions: ['classrooms.schedule'] } as never);
      const sessions = new StaffSessionsService(scoped, changes);
      sessions.listOccurrences = changes.listOccurrences;
      const read = () =>
        sessions.read('staff', ids.org, ids.schedule, FIRST.toISOString());

      await expect(read()).resolves.toMatchObject({
        occurrenceKey: FIRST.toISOString(),
        originalEndAt: minutesAfter(FIRST, 60).toISOString(),
        recurring: true,
        booking: {
          enrollmentId: ids.enrollment,
          canCancel: false,
          familyCancellation: null,
        },
      });
      expect(permission).toHaveBeenCalledWith('staff', ids.org, 'classrooms.schedule', {
        scheduleId: ids.schedule,
      });
      expect(await findBookedEnrollment(tx, ids.org, recurrence)).toBe(ids.enrollment);

      permission.mockResolvedValue({
        permissions: ['classrooms.schedule', 'billing.operate'],
      } as never);
      const { booking } = await read();
      expect(booking).toMatchObject({ canCancel: true });
      const billable = booking!.familyCancellation!.billable;

      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      await expect(
        changes.cancel('staff', 'token', ids.org, ids.enrollment, {
          occurrenceKey: FIRST.toISOString(),
          cancelledBy: 'family',
          reason: 'Family is away',
          operationKey: 'staff-cancel-stale',
          expectedBillable: !billable,
        }),
      ).rejects.toThrow('Whether the family is charged has changed');
      expect(await tx.tutoringLessonChange.count({ where: { orgId: ids.org } })).toBe(0);

      await tx.tutoringEnrollment.update({
        where: { id: ids.enrollment },
        data: { status: 'withdrawn' },
      });
      await expect(read()).resolves.toMatchObject({ booking: null });
      sessions.listOccurrences = async () => [];
      await expect(read()).rejects.toThrow('no longer on the calendar');
    }));

  it('bills a make-up once in place of its cancelled lesson', () =>
    inRollback(async (service, tx, ids) => {
      await cancel(tx, ids, FIRST, 'tutor', minutesAfter(FIRST, -60 * 48));
      await service.sweep(minutesAfter(FIRST, -60 * 47));
      // The make-up moves the lesson (same key) to a new time and is taught.
      cancelledKeys.clear();
      await tx.tutoringLessonChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          kind: 'makeup',
          scheduledStartAt: FIRST,
          scheduledEndAt: minutesAfter(FIRST, 60),
          replacementStartAt: minutesAfter(FIRST, 60 * 24),
          replacementEndAt: minutesAfter(FIRST, 60 * 25),
          reason: 'Make-up',
          actorAccountId: ids.staff,
          operationKey: 'makeup:first',
          createdAt: minutesAfter(FIRST, -60 * 46),
        },
      });
      // A second, concurrent make-up for the same lesson is refused.
      await tx.$executeRaw`savepoint second_makeup`;
      await expect(
        tx.tutoringLessonChange.create({
          data: {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            scheduleId: ids.schedule,
            occurrenceKey: FIRST,
            kind: 'makeup',
            scheduledStartAt: FIRST,
            scheduledEndAt: minutesAfter(FIRST, 60),
            replacementStartAt: minutesAfter(FIRST, 60 * 48),
            replacementEndAt: minutesAfter(FIRST, 60 * 49),
            reason: 'Second make-up',
            actorAccountId: ids.staff,
            operationKey: 'makeup:first:again',
          },
        }),
      ).rejects.toThrow();
      await tx.$executeRaw`rollback to savepoint second_makeup`;
      await completion(
        tx,
        ids,
        ids.tutor,
        'educator',
        FIRST,
        'confirmed',
        minutesAfter(FIRST, 60 * 26),
      );
      await service.sweep(minutesAfter(FIRST, 60 * 27));
      const versions = await tx.lessonCharge.findMany({
        where: { orgId: ids.org, occurrenceKey: FIRST },
        orderBy: { version: 'asc' },
      });
      // Not billable while cancelled, then charged once for the make-up.
      expect(versions.map((row) => row.outcome)).toEqual(['not_billable', 'billable']);
      expect(versions.filter((row) => row.outcome === 'billable')).toHaveLength(1);
    }));

  it('moves lessons to a new billing family and tutor from the effective date only (TEST-005)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.tutoringEnrollmentChange.createMany({
        data: [
          {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            kind: 'billing_family',
            effectiveFrom: new Date('2038-01-10T00:00:00Z'),
            billingFamilyId: ids.otherFamily,
            reason: 'Custody change',
            actorAccountId: ids.staff,
            operationKey: 'family-change',
          },
          {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            kind: 'tutor',
            effectiveFrom: new Date('2038-01-10T00:00:00Z'),
            tutorProfileId: ids.otherTutor,
            reason: 'Tutor moved',
            actorAccountId: ids.staff,
            operationKey: 'tutor-change',
          },
        ],
      });
      for (const [key, tutor] of [
        [FIRST, ids.tutor],
        [SECOND, ids.otherTutor],
      ] as const)
        await completion(
          tx,
          ids,
          tutor,
          'educator',
          key,
          'auto_confirmed',
          minutesAfter(key, 65),
        );
      await service.sweep(minutesAfter(SECOND, 120));
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      expect(
        charges.map((row) => [
          row.billingFamilyId,
          row.tutorProfileId,
          Number(row.familyPriceMinor),
        ]),
      ).toEqual([
        [ids.family, ids.tutor, 4500],
        // The classroom keeps its rate under the new tutor (REQ-019).
        [ids.otherFamily, ids.otherTutor, 4500],
      ]);
    }));

  it('moves a class to the family’s new currency from today: credit back in the old one, later lessons priced again in the new (ADR-035)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const now = minutesAfter(FIRST, 24 * 60);
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const usd = await fundLesson(tx, ids, SECOND);
      // In force from before today's real date, which the currency screens read.
      await tx.$executeRaw`insert into public.org_billing_settings
          (org_id, effective_from, currency, billing_timezone, created_by_account_id)
        values (${ids.org}::uuid, '2026-01-01', 'USD', 'UTC', ${ids.staff}::uuid)`;
      await tx.familyCurrencySetting.create({
        data: {
          orgId: ids.org,
          currency: 'AUD',
          enabled: true,
          createdByAccountId: ids.staff,
        },
      });
      // January's locked rate: 0.65 USD per AUD.
      await tx.tutorPayFxRate.create({
        data: {
          orgId: ids.org,
          periodMonth: new Date('2038-01-01T00:00:00Z'),
          billingCurrency: 'AUD',
          payCurrency: 'USD',
          rate: '0.65',
          source: 'feed',
        },
      });
      const changes = new EnrollmentChangesService(
        scoped,
        {} as never,
        new CreditRefundsService(scoped, {} as never, { register: jest.fn() } as never),
        { reconcileAllSchedulesForLearningSpace: jest.fn() } as never,
      );
      changes.now = () => now;
      changes.listOccurrences = async (_org, _schedules, from, to) =>
        [FIRST, SECOND]
          .filter((key) => key >= from && key < to)
          .map((key) => ({
            scheduleId: ids.schedule,
            occurrenceKey: key,
            startAt: key,
            endAt: minutesAfter(key, 60),
          }));
      const currencies = new FamilyCurrenciesService(scoped);
      const move = () =>
        currencies.setByStaff(
          'auth',
          ids.org,
          ids.family,
          { currency: 'AUD', reason: 'The family moved to Australia' },
          (inner, input) => changes.moveFamilyToCurrency(inner, input),
        );
      await expect(move()).resolves.toMatchObject({
        currency: 'AUD',
        movedClassCount: 1,
      });
      // Asking again changes nothing.
      await expect(move()).resolves.toMatchObject({
        currency: 'AUD',
        movedClassCount: 0,
      });

      expect(
        await tx.tutoringEnrollment.findUniqueOrThrow({ where: { id: ids.enrollment } }),
      ).toMatchObject({ billingCurrency: 'AUD' });
      const [change] = await tx.tutoringEnrollmentChange.findMany({
        where: { orgId: ids.org, enrollmentId: ids.enrollment },
      });
      expect(change).toMatchObject({
        kind: 'billing_currency',
        currency: 'AUD',
        effectiveFrom: new Date('2038-01-06T00:00:00Z'),
        releasedCreditMinor: 4500n,
      });
      // The USD credit for the next lesson is the family's again, in USD.
      expect(await readBalances(tx, usd.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
      });

      for (const key of [FIRST, SECOND])
        await completion(
          tx,
          ids,
          ids.tutor,
          'educator',
          key,
          'auto_confirmed',
          minutesAfter(key, 65),
        );
      await service.sweep(minutesAfter(SECOND, 120));
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      expect(
        charges.map((row) => ({
          currency: row.currency,
          account: row.billingAccountId === usd.id ? 'usd' : 'other',
          family: Number(row.familyPriceMinor),
          tutor: Number(row.tutorPayMinor),
          academyCurrency: row.academyCurrency,
        })),
      ).toEqual([
        // Taught before the move: the booked USD price.
        {
          currency: 'USD',
          account: 'usd',
          family: 4500,
          tutor: 4000,
          academyCurrency: null,
        },
        // After it: US$40.00 pay is A$61.54, the US$5.00 margin A$7.69, rounded up to A$70.
        {
          currency: 'AUD',
          account: 'other',
          family: 7000,
          tutor: 6154,
          academyCurrency: 'USD',
        },
      ]);

      // Phase 3b: staff read both lessons in USD at the stored rates. The AUD
      // lesson was priced at January's rate, so the rate gained or lost nothing.
      const staffArea = new BillingStaffAreaService(scoped, {} as never, {} as never);
      const report = await staffArea.report(
        'auth',
        ids.org,
        'revenue_margin',
        { from: '2038-01-01', to: '2038-02-01' },
        now,
      );
      expect(report.columns.slice(-4)).toEqual([
        'Academy currency',
        'Family price (academy)',
        'Margin (academy)',
        'Exchange gain or loss (academy)',
      ]);
      expect(report.rows.map((row) => row.slice(-4))).toEqual([
        ['USD', 45, 5, 0],
        // A$70 at 0.65; the A$8.46 margin is US$5.50.
        ['USD', 45.5, 5.5, 0],
        ['USD', 90.5, 10.5, 0],
      ]);
      expect(report.rows.at(-1)![0]).toBe('Total');
      jest
        .spyOn(
          staffArea as never as { buildQueue: () => Promise<unknown[]> },
          'buildQueue',
        )
        .mockResolvedValue([]);
      const overview = await staffArea.overview(
        'auth',
        ids.org,
        minutesAfter(SECOND, 120),
      );
      expect(overview.lessonsInAcademy).toEqual({
        currency: 'USD',
        familyPriceMinor: 9050,
        marginMinor: 1050,
        exchangeMinor: 0,
        unconvertedCount: 0,
      });

      // The class's currency changes only through a currency change.
      await tx.$executeRaw`savepoint direct_currency`;
      await expect(
        tx.$executeRaw`update public.tutoring_enrollments set billing_currency = 'LKR'
          where id = ${ids.enrollment}::uuid`,
      ).rejects.toThrow('only through a billing currency change');
      await tx.$executeRaw`rollback to savepoint direct_currency`;
    }));

  it('ends a class after its free lesson and requests back only that class’s paid credit (ADR-017)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const now = minutesAfter(FIRST, 24 * 60);
      const { authId, recurrence } = await familyChanges(tx, ids, scoped, service, now);
      const account = await fundLesson(tx, ids, SECOND);
      // Credit the family bought for something else must stay theirs to spend.
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'purchase:other-class',
        operation: { type: 'purchase', amountMinor: 9900 },
        actor: { kind: 'stripe', id: null },
      });
      const changes = new EnrollmentChangesService(
        scoped,
        {} as never,
        new CreditRefundsService(scoped, {} as never, { register: jest.fn() } as never),
        { reconcileAllSchedulesForLearningSpace: jest.fn() } as never,
      );
      changes.now = () => now;
      changes.listOccurrences = async (_org, _schedules, from, to) =>
        [FIRST, SECOND]
          .filter((key) => key >= from && key < to)
          .map((key) => ({
            scheduleId: ids.schedule,
            occurrenceKey: key,
            startAt: key,
            endAt: minutesAfter(key, 60),
          }));
      const preview = () =>
        changes.previewIntroductoryGuarantee(authId, ids.org, ids.family, ids.enrollment);
      const use = () =>
        changes.useIntroductoryGuarantee(
          authId,
          ids.org,
          ids.family,
          ids.enrollment,
          'not-a-fit-1',
        );

      // A class that did not start with an offer has no guarantee.
      await expect(preview()).resolves.toMatchObject({ available: false });
      await expect(use()).rejects.toThrow('before the first paid lesson');

      const lesson = (key: Date, free: boolean) => ({
        startAt: key.toISOString(),
        endAt: minutesAfter(key, 60).toISOString(),
        billingDate: key.toISOString().slice(0, 10),
        priceMinor: free ? 0 : 4500,
        ...(free ? { introductoryDiscountMinor: 4500 } : {}),
      });
      await tx.$executeRaw`
        update public.tutoring_enrollments
           set quote = quote || ${JSON.stringify({ lessons: [lesson(FIRST, true), lesson(SECOND, false)] })}::jsonb
         where id = ${ids.enrollment}::uuid
      `;
      await expect(preview()).resolves.toEqual({
        available: true,
        availableUntil: SECOND.toISOString(),
        refundMinor: 4500,
        currency: 'USD',
      });

      const result = { refundMinor: 4500, currency: 'USD', refundRequested: true };
      await expect(use()).resolves.toEqual(result);
      // A retried tap neither ends the class twice nor asks for a second refund.
      await expect(use()).resolves.toEqual(result);

      expect(
        await tx.creditRefundRequest.findMany({ where: { orgId: ids.org } }),
      ).toEqual([
        expect.objectContaining({
          amountMinor: 4500n,
          status: 'requested',
          origin: 'family',
        }),
      ]);
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 14400,
        paid_reserved: 0,
      });
      expect(
        await tx.tutoringEnrollment.findUniqueOrThrow({ where: { id: ids.enrollment } }),
      ).toMatchObject({ status: 'withdrawn' });
      // The taught lesson stays on the calendar; the weekly time is free after it.
      const [series] = await tx.$queryRaw<Array<{ until: Date }>>`
        select until from public.class_schedule_recurrence where id = ${recurrence}::uuid
      `;
      expect(series!.until > FIRST && series!.until < SECOND).toBe(true);
    }));

  it('recalculates a draft pay-after bill when a billed lesson is cancelled (TASK-015)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.tutoringPaymentOptionChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          effectiveFrom: new Date('2038-01-01T00:00:00Z'),
          reason: 'Spec',
          actorAccountId: ids.staff,
          operationKey: 'switch-pay-after',
          payingGuardianAccountId: ids.staff,
          acceptedTermsVersion: 'terms-1',
        },
      });
      for (const key of [FIRST, SECOND])
        await completion(
          tx,
          ids,
          ids.tutor,
          'educator',
          key,
          'auto_confirmed',
          minutesAfter(key, 65),
        );
      await service.sweep(minutesAfter(SECOND, 120));
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      const draft = await tx.billingDocument.create({
        data: {
          orgId: ids.org,
          billingAccountId: account.id,
          currency: 'USD',
          kind: 'lessons_bill',
          periodMonth: new Date('2038-01-01T00:00:00Z'),
          subtotalMinor: 9000n,
          totalDueMinor: 9000n,
          generationKey: `bill:${account.id}:2038-01-01`,
        },
      });
      await tx.billingDocumentLine.createMany({
        data: charges.map((charge) => ({
          orgId: ids.org,
          documentId: draft.id,
          lineKind: 'lesson',
          enrollmentId: ids.enrollment,
          learnerProfileId: ids.learner,
          description: `Lesson on ${charge.billingDate.toISOString().slice(0, 10)}`,
          lessonChargeId: charge.id,
          lessonCount: 1,
          amountMinor: 4500n,
        })),
      });

      // Staff record the second lesson as cancelled by the tutor after the fact.
      await tx.tutoringLessonChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          scheduleId: ids.schedule,
          occurrenceKey: SECOND,
          kind: 'cancellation',
          cancellation: 'tutor',
          scheduledStartAt: SECOND,
          scheduledEndAt: minutesAfter(SECOND, 60),
          reason: 'Tutor did not teach',
          actorAccountId: ids.staff,
          operationKey: 'cancel-second',
          createdAt: minutesAfter(SECOND, 130),
        },
      });
      await expect(service.sweep(minutesAfter(SECOND, 140))).resolves.toMatchObject({
        changed: 1,
      });
      expect(
        await tx.billingDocument.findUniqueOrThrow({ where: { id: draft.id } }),
      ).toMatchObject({ status: 'draft', subtotalMinor: 4500n, totalDueMinor: 4500n });
      expect(
        await tx.billingDocumentLine.count({ where: { documentId: draft.id } }),
      ).toBe(1);
    }));

  it('moves a lesson already on the old family’s draft to the new family’s draft (TASK-015)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.tutoringPaymentOptionChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          effectiveFrom: new Date('2038-01-01T00:00:00Z'),
          reason: 'Spec',
          actorAccountId: ids.staff,
          operationKey: 'switch-pay-after',
          payingGuardianAccountId: ids.staff,
          acceptedTermsVersion: 'terms-1',
        },
      });
      for (const key of [FIRST, SECOND])
        await completion(
          tx,
          ids,
          ids.tutor,
          'educator',
          key,
          'auto_confirmed',
          minutesAfter(key, 65),
        );
      await service.sweep(minutesAfter(SECOND, 120));
      const [oldAccount, newAccount] = await Promise.all(
        [ids.family, ids.otherFamily].map((familyId) =>
          ensureBillingAccount(tx, { orgId: ids.org, familyId, currency: 'USD' }),
        ),
      );
      const charges = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { occurrenceKey: 'asc' },
      });
      const draft = (accountId: string, subtotal: bigint) =>
        tx.billingDocument.create({
          data: {
            orgId: ids.org,
            billingAccountId: accountId,
            currency: 'USD',
            kind: 'lessons_bill',
            periodMonth: new Date('2038-01-01T00:00:00Z'),
            subtotalMinor: subtotal,
            totalDueMinor: subtotal,
            generationKey: `bill:${accountId}:2038-01-01`,
          },
        });
      const oldDraft = await draft(oldAccount!.id, 9000n);
      const newDraft = await draft(newAccount!.id, 0n);
      await tx.billingDocumentLine.createMany({
        data: charges.map((charge) => ({
          orgId: ids.org,
          documentId: oldDraft.id,
          lineKind: 'lesson',
          enrollmentId: ids.enrollment,
          learnerProfileId: ids.learner,
          description: `Lesson on ${charge.billingDate.toISOString().slice(0, 10)}`,
          lessonChargeId: charge.id,
          lessonCount: 1,
          amountMinor: 4500n,
        })),
      });

      // Staff move billing to the other family from 10 January; the change
      // re-queues lessons already evaluated (enrollment-changes.service.ts).
      await tx.tutoringEnrollmentChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          kind: 'billing_family',
          effectiveFrom: new Date('2038-01-10T00:00:00Z'),
          billingFamilyId: ids.otherFamily,
          reason: 'Custody change',
          actorAccountId: ids.staff,
          operationKey: 'family-change',
        },
      });
      await tx.$executeRaw`
        update public.lesson_billing_states set next_check_at = now()
         where org_id = ${ids.org}::uuid and enrollment_id = ${ids.enrollment}::uuid
      `;
      await expect(service.sweep(minutesAfter(SECOND, 140))).resolves.toMatchObject({
        changed: 1,
      });
      expect(
        await tx.billingDocument.findUniqueOrThrow({ where: { id: oldDraft.id } }),
      ).toMatchObject({ status: 'draft', subtotalMinor: 4500n });
      expect(
        await tx.billingDocument.findUniqueOrThrow({ where: { id: newDraft.id } }),
      ).toMatchObject({ status: 'draft', subtotalMinor: 4500n, totalDueMinor: 4500n });
      const moved = await tx.billingDocumentLine.findFirstOrThrow({
        where: { documentId: newDraft.id },
      });
      expect(
        await tx.lessonCharge.findUniqueOrThrow({ where: { id: moved.lessonChargeId! } }),
      ).toMatchObject({
        billingFamilyId: ids.otherFamily,
        occurrenceKey: SECOND,
        version: 2,
      });
    }));

  it('records who attended a group session, billing each student and closing the report', () =>
    inRollback(async (service, tx, ids, scoped) => {
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      signIn(['classrooms.attendance', 'classrooms.approve_attendance'], ids.staff);
      const classmate = await addClassmate(tx, ids);
      const now = minutesAfter(FIRST, 24 * 60);
      const report = async (disputedAt: Date) => {
        await tx.$executeRaw`delete from public.class_session_completions where org_id = ${ids.org}::uuid`;
        await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', disputedAt);
        await tx.$executeRaw`update public.class_session_completions
          set status = 'disputed', disputed_at = ${disputedAt} where org_id = ${ids.org}::uuid`;
      };
      const reports = () =>
        (
          new StaffHomeService(scoped, {} as never, {} as never) as unknown as {
            countDisputedSessions(org: string, now: Date, scope: object): Promise<number>;
          }
        ).countDisputedSessions(ids.org, now, { all: true });
      const attendance = new SessionAttendanceService(
        scoped,
        { adminDispute: jest.fn(), adminConfirm: jest.fn(async () => ({})) } as never,
        new LessonChangesService(scoped, {} as never, service, {} as never),
      );
      const bill = async (enrollmentId: string) => {
        await service.evaluate(
          {
            orgId: ids.org,
            enrollmentId,
            scheduleId: ids.schedule,
            occurrenceKey: FIRST,
          },
          now,
        );
        const [state] = await tx.$queryRaw<Array<{ status: string }>>`
          select status from public.lesson_billing_states
           where org_id = ${ids.org}::uuid and enrollment_id = ${enrollmentId}::uuid`;
        return state?.status;
      };

      await report(new Date(Date.now() - 60_000));
      expect(await reports()).toBe(1);
      expect(await bill(ids.enrollment)).toBe('on_hold');

      await tx.$executeRaw`update public.tutoring_enrollments
        set policy_snapshot = policy_snapshot || '{"noShowBillable": false}'
        where id = ${classmate.enrollment}::uuid`;
      const session = { scheduleId: ids.schedule, occurrenceKey: FIRST.toISOString() };
      await attendance.record('auth', ids.org, {
        ...session,
        outcome: 'completed',
        absentEnrollmentIds: [classmate.enrollment],
        reason: 'One student was ill',
      });
      expect(await reports()).toBe(0);
      expect(await bill(ids.enrollment)).toBe('billable');
      expect(await bill(classmate.enrollment)).toBe('not_billable');

      const view = await attendance.billing('auth', ids.org, {}, now);
      expect(view.studentsBySchedule[ids.schedule]).toHaveLength(2);
      expect(view.decisions.map((item) => [item.enrollmentId, item.decision])).toEqual(
        expect.arrayContaining([
          [ids.enrollment, 'delivered'],
          [classmate.enrollment, 'student_absent'],
        ]),
      );

      // Reported again after the decision: it needs staff once more.
      await report(new Date(Date.now() + 60_000));
      expect(await reports()).toBe(1);
    }));

  it('releases a lesson when a parent says it took place, for their own child only (ADR-044)', () =>
    inRollback(async (service, tx, ids) => {
      const classmate = await addClassmate(tx, ids);
      const parent = await addParent(tx, ids);
      const at = minutesAfter(FIRST, 70);
      await completion(tx, ids, parent, 'guardian', FIRST, 'confirmed', at);
      const now = minutesAfter(FIRST, 80);
      const mine = (await service.dueLessons(now)).filter((row) => row.orgId === ids.org);
      expect(mine.map((row) => row.enrollmentId)).toEqual([ids.enrollment]);
      await service.evaluate(mine[0]!, now);
      await service.evaluate({ ...mine[0]!, enrollmentId: classmate.enrollment }, now);
      expect(await billingStatus(tx, ids.enrollment)).toBe('billable');
      expect(await billingStatus(tx, classmate.enrollment)).toBe('waiting');

      // Their report holds it, though the tutor says it went ahead.
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', at);
      await tx.$executeRaw`update public.class_session_completions
        set status = 'disputed', disputed_at = ${now}, updated_at = ${now}
        where org_id = ${ids.org}::uuid and profile_id = ${parent}::uuid`;
      const later = minutesAfter(FIRST, 90);
      await service.evaluate(mine[0]!, later);
      await service.evaluate({ ...mine[0]!, enrollmentId: classmate.enrollment }, later);
      expect(await billingStatus(tx, ids.enrollment)).toBe('on_hold');
      expect(await billingStatus(tx, classmate.enrollment)).toBe('billable');
    }));

  it('keeps an absence from attendance staff on hold until billing staff decide it (ADR-044)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      jest.spyOn(billingStaff, 'requireBillingStaff').mockResolvedValue(ids.staff);
      const now = minutesAfter(FIRST, 24 * 60);
      await completion(
        tx,
        ids,
        ids.tutor,
        'educator',
        FIRST,
        'confirmed',
        minutesAfter(FIRST, 70),
      );
      const attendance = new SessionAttendanceService(
        scoped,
        { adminDispute: jest.fn(), adminConfirm: jest.fn(async () => ({})) } as never,
        new LessonChangesService(scoped, {} as never, service, {} as never),
      );
      const home = new StaffHomeService(
        scoped,
        {} as never,
        {} as never,
      ) as unknown as Record<
        'countAttendanceToDecide' | 'countUnconfirmedSessions',
        (org: string, now: Date, scope: object) => Promise<number>
      >;
      const answer = {
        scheduleId: ids.schedule,
        occurrenceKey: FIRST.toISOString(),
        outcome: 'no_show' as const,
        reason: 'The student never joined',
      };
      const evaluate = async () => {
        // The lesson is in 2038 and staff answer today, so forget it was looked at then.
        await tx.$executeRaw`update public.lesson_billing_states
          set inputs_seen_at = '2026-01-01', next_check_at = null
          where org_id = ${ids.org}::uuid`;
        const due = (await service.dueLessons(now)).filter(
          (row) => row.orgId === ids.org && row.enrollmentId === ids.enrollment,
        );
        for (const scope of due) await service.evaluate(scope, now);
        return billingStatus(tx, ids.enrollment);
      };
      expect(await evaluate()).toBe('billable');

      signIn(['classrooms.attendance'], ids.staff);
      await expect(attendance.record('auth', ids.org, answer)).resolves.toEqual({
        undoable: false,
        waitingForBilling: true,
        undoId: null,
      });
      expect(await evaluate()).toBe('on_hold');
      const view = await attendance.billing('auth', ids.org, {}, now);
      expect(view).toMatchObject({
        canDecide: false,
        decisions: [],
        proposals: [{ outcome: 'no_show', reason: answer.reason, verifiedMinutes: null }],
      });
      expect(await home.countAttendanceToDecide(ids.org, now, { all: true })).toBe(1);

      signIn(['classrooms.attendance', 'classrooms.approve_attendance'], ids.staff);
      await attendance.record('auth', ids.org, answer);
      expect((await attendance.billing('auth', ids.org, {}, now)).proposals).toEqual([]);
      expect(await home.countAttendanceToDecide(ids.org, now, { all: true })).toBe(0);
      expect(await home.countUnconfirmedSessions(ids.org, now, { all: true })).toBe(0);
      expect(await evaluate()).not.toBe('on_hold');
    }));

  it('undoes a decision for a minute, back to the answer that was waiting (ADR-044)', () =>
    inRollback(async (service, tx, ids, scoped) => {
      const at = minutesAfter(FIRST, 70);
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', at);
      const answers = () =>
        tx.classSessionCompletion.findMany({
          where: { orgId: ids.org },
          select: { status: true, resolvedAt: true, verifiedMinutes: true },
        });
      const before = await answers();
      const attendance = new SessionAttendanceService(
        scoped,
        {
          adminConfirm: jest.fn(),
          adminDispute: jest.fn(() =>
            tx.classSessionCompletion.updateMany({
              where: { orgId: ids.org },
              data: { status: 'disputed', resolvedAt: null, updatedAt: new Date() },
            }),
          ),
        } as never,
        new LessonChangesService(scoped, {} as never, service, {} as never),
      );
      const now = minutesAfter(FIRST, 24 * 60);
      const view = () => attendance.billing('auth', ids.org, {}, now);
      const answer = {
        scheduleId: ids.schedule,
        occurrenceKey: FIRST.toISOString(),
        outcome: 'tutor_absent' as const,
        reason: 'The tutor never joined',
      };
      const scope = {
        orgId: ids.org,
        enrollmentId: ids.enrollment,
        scheduleId: ids.schedule,
        occurrenceKey: FIRST,
      };
      await service.evaluate(scope, now);
      expect(await billingStatus(tx, ids.enrollment)).toBe('billable');
      const charges = () => tx.lessonCharge.count({ where: { orgId: ids.org } });
      const charged = await charges();

      signIn(['classrooms.attendance'], ids.staff);
      await attendance.record('auth', ids.org, answer);
      signIn(['classrooms.attendance', 'classrooms.approve_attendance'], ids.staff);
      const { undoId } = await attendance.record('auth', ids.org, answer);
      expect(await view()).toMatchObject({ decisions: [{}], proposals: [] });
      expect((await answers())[0]!.status).toBe('disputed');

      signIn(
        ['classrooms.attendance', 'classrooms.approve_attendance'],
        ids.learnerAccount,
      );
      await expect(attendance.undo('auth', ids.org, undoId!)).rejects.toThrow(
        'Only the person',
      );
      signIn(['classrooms.attendance', 'classrooms.approve_attendance'], ids.staff);
      await attendance.undo('auth', ids.org, undoId!);
      expect(await view()).toMatchObject({
        decisions: [],
        proposals: [{ outcome: 'tutor_absent' }],
      });
      expect(await answers()).toEqual(before);
      expect(await charges()).toBe(charged);
      // Due once more, held by the waiting answer, and then settled.
      const due = async () =>
        (await service.dueLessons(now)).filter((row) => row.orgId === ids.org).length;
      expect(await due()).toBe(1);
      await service.evaluate(scope, now);
      expect(await billingStatus(tx, ids.enrollment)).toBe('on_hold');
      expect(await due()).toBe(0);
      await expect(attendance.undo('auth', ids.org, undoId!)).rejects.toThrow('too late');
    }));

  it.each([
    ['after a minute', 'too late', 61_000, false],
    ['once somebody answered since', 'changed since', 0, true],
  ])('refuses to undo a decision %s (ADR-044)', (_, message, age, answered) =>
    inRollback(async (service, tx, ids, scoped) => {
      signIn(['classrooms.attendance', 'classrooms.approve_attendance'], ids.staff);
      const createdAt = new Date(Date.now() - age);
      const { id: resolution } = await tx.lessonBillingResolution.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          occurrenceKey: FIRST,
          decision: 'teacher_absent',
          actorAccountId: ids.staff,
          reason: 'The tutor never joined',
          createdAt,
        },
      });
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', FIRST);
      const row = await tx.classSessionCompletion.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      const { id } = await tx.sessionAttendanceDecision.create({
        data: {
          orgId: ids.org,
          scheduleId: ids.schedule,
          occurrenceKey: FIRST,
          resolutionIds: [resolution],
          completions: answered
            ? [{ id: row.id, changedAt: createdAt.toISOString(), before: {} }]
            : [],
          decidedByAccountId: ids.staff,
          createdAt,
        },
      });
      await expect(
        new SessionAttendanceService(scoped, {} as never, {} as never).undo(
          'auth',
          ids.org,
          id,
        ),
      ).rejects.toThrow(message);
    }),
  );

  it('lets a decision be marked undone only once, and changes nothing else on it', () =>
    inRollback(async (_service, tx, ids) => {
      const { id } = await tx.lessonBillingResolution.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          occurrenceKey: FIRST,
          decision: 'teacher_absent',
          actorAccountId: ids.staff,
          reason: 'The tutor never joined',
        },
      });
      const refused = async (data: Prisma.LessonBillingResolutionUpdateInput) => {
        await tx.$executeRaw`savepoint attempt`;
        await expect(
          tx.lessonBillingResolution.update({ where: { id }, data }),
        ).rejects.toThrow('append-only');
        await tx.$executeRaw`rollback to savepoint attempt`;
      };
      const undone = { undoneAt: new Date(), undoneByAccountId: ids.staff };
      await refused({ reason: 'Something else' });
      await refused({ ...undone, reason: 'Something else' });
      await tx.lessonBillingResolution.update({ where: { id }, data: undone });
      await refused({ undoneAt: null, undoneByAccountId: null });
    }));

  it('counts a billed session nobody answered in time (ADR-044)', () =>
    inRollback(async (_service, tx, ids, scoped) => {
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', FIRST);
      await tx.$executeRaw`update public.class_session_completions
        set status = 'pending', confirmed_at = null, resolved_at = null
        where org_id = ${ids.org}::uuid`;
      const home = new StaffHomeService(scoped, {} as never, {} as never) as unknown as {
        countUnconfirmedSessions(org: string, now: Date, scope: object): Promise<number>;
      };
      const count = (days: number) =>
        home.countUnconfirmedSessions(ids.org, minutesAfter(FIRST, days * 1440), {
          all: true,
        });
      expect(await count(1)).toBe(0);
      expect(await count(5)).toBe(1);
    }));
});

/** Staff with these permissions from their role. */
function signIn(permissions: string[], accountId: string) {
  const access = { accountId, permissions } as never;
  jest.spyOn(teamAccess, 'requireOrgPermissionOn').mockResolvedValue(access);
  jest
    .spyOn(teamAccess, 'requireOrgPermissionScope')
    .mockResolvedValue({ access, scope: { all: true } });
}

async function billingStatus(tx: Prisma.TransactionClient, enrollmentId: string) {
  const state = await tx.lessonBillingState.findFirst({ where: { enrollmentId } });
  return state?.status;
}

/** A parent linked to the first student. */
async function addParent(tx: Prisma.TransactionClient, ids: Fixture) {
  const account = randomUUID();
  const profile = randomUUID();
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${account}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
    values (${profile}::uuid, ${ids.org}::uuid, ${account}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${account}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
  return profile;
}

type Fixture = Awaited<ReturnType<typeof seed>>;

/** What the calendar change told the classroom's members. */
async function calendarNotices(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  kind: 'session_cancel' | 'session_reschedule',
) {
  const rows = await tx.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
    select payload from public.event_outbox
     where org_id = ${ids.org}::uuid and event_kind = ${kind}`;
  return rows.map((row) => row.payload);
}

async function completion(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  profileId: string,
  role: 'child' | 'educator' | 'guardian',
  occurrenceKey: Date,
  status: 'confirmed' | 'auto_confirmed',
  resolvedAt: Date,
) {
  await tx.$executeRaw`
    insert into public.class_session_completions
      (org_id, schedule_id, occurrence_key, profile_id, role, status, session_end_at,
       expires_at, resolved_at, confirmed_at, updated_at)
    values (${ids.org}::uuid, ${ids.schedule}::uuid, ${occurrenceKey}, ${profileId}::uuid,
            ${role}::public.class_schedule_participant_role,
            ${status}::public.class_session_completion_status,
            ${minutesAfter(occurrenceKey, 60)}, ${minutesAfter(occurrenceKey, 60 + 3 * 24 * 60)},
            ${resolvedAt}, ${resolvedAt}, ${resolvedAt})
  `;
}

/** A second student in the class, billed to the other family. */
async function addClassmate(tx: Prisma.TransactionClient, ids: Fixture) {
  const second = {
    learnerAccount: randomUUID(),
    learner: randomUUID(),
    hold: randomUUID(),
    enrollment: randomUUID(),
    family: ids.otherFamily,
  };
  await tx.$executeRaw`update public.learning_spaces set kind = 'small_group' where id = ${ids.classroom}::uuid`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${second.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind)
    values (${second.learner}::uuid, ${ids.org}::uuid, ${second.learnerAccount}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    select ${second.hold}::uuid, org_id, 'hold-2', ${second.family}::uuid, ${second.learner}::uuid, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id
      from public.booking_holds where id = ${ids.hold}::uuid`;
  await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
      confirmation_method, classroom_id, provisioning_status, provisioned_at, billing_currency, created_at)
    select ${second.enrollment}::uuid, org_id, ${second.hold}::uuid, ${second.family}::uuid, ${second.learner}::uuid, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
      confirmation_method, classroom_id, provisioning_status, provisioned_at, billing_currency, created_at + interval '1 second'
      from public.tutoring_enrollments where id = ${ids.enrollment}::uuid`;
  return second;
}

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
    otherFamily: randomUUID(),
    otherTutorAccount: randomUUID(),
    otherTutor: randomUUID(),
  };
  const quote = {
    pricing: [
      {
        startAt: FIRST.toISOString(),
        billingDate: '2038-01-05',
        snapshot: {
          lessonDate: '2038-01-05',
          baseMinutes: 60,
          lessonMinutes: 60,
          tutorRateMinor: 4000,
          margin: { kind: 'fixed', minorUnits: 500 },
          tutorPayMinor: 4000,
          marginMinor: 500,
          discountMinor: 0,
          familySubtotalMinor: 4500,
        },
      },
    ],
  };
  const policy = {
    billingTimezone: 'UTC',
    baseMinutes: 60,
    noShowBillable: true,
    cancellationCutoffHours: 24,
    lateCancellationBillable: true,
  };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Lesson charge spec', ${'lesson-charge-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.org_add_ons (org_id, add_on, enabled)
    values (${ids.org}::uuid, 'lesson_self_service', true)`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family'), (${ids.otherFamily}::uuid, ${ids.org}::uuid, 'Other family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid), (${ids.otherTutorAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child'),
    (${ids.otherTutor}::uuid, ${ids.org}::uuid, ${ids.otherTutorAccount}::uuid, 'educator')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid), (${ids.otherTutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2037-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2037-12-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2037-12-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${FIRST}, ${minutesAfter(FIRST, 60)}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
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
