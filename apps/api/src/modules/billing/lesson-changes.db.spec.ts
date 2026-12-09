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
} from './credit-ledger.repository';
import { LessonChargesService } from './lesson-charges.service';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

const FIRST = new Date('2027-01-05T17:00:00.000Z');
const SECOND = new Date('2027-01-12T17:00:00.000Z');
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
          const service = new LessonChargesService(scoped as unknown as PrismaService);
          // A cancelled lesson is off the calendar: the lookup no longer finds it.
          service.useOccurrenceLookup(async (_org, _schedule, start) =>
            cancelledKeys.has(start.getTime())
              ? null
              : { endAt: minutesAfter(start, 60) },
          );
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  const cancelledKeys = new Set<number>();
  beforeEach(() => cancelledKeys.clear());

  async function fundLesson(tx: Prisma.TransactionClient, ids: Fixture, key: Date) {
    const account = await ensureBillingAccount(tx, {
      orgId: ids.org,
      familyId: ids.family,
      currency: 'USD',
    });
    await postLedgerOperation(tx, {
      orgId: ids.org,
      billingAccountId: account.id,
      operationKey: `purchase:${key.toISOString()}`,
      operation: { type: 'purchase', amountMinor: 4500 },
      actor: { kind: 'stripe', id: null },
    });
    await postLedgerOperation(tx, {
      orgId: ids.org,
      billingAccountId: account.id,
      operationKey: `reserve:${key.toISOString()}`,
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

  it('releases the credit of a tutor-cancelled lesson without any refund, and charges a late family cancellation from its reservation', () =>
    inRollback(async (service, tx, ids) => {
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
      // No refund was asked of Stripe: the credit is simply available again.
      expect(await tx.creditRefundRequest.count({ where: { orgId: ids.org } })).toBe(0);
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
            effectiveFrom: new Date('2027-01-10T00:00:00Z'),
            billingFamilyId: ids.otherFamily,
            reason: 'Custody change',
            actorAccountId: ids.staff,
            operationKey: 'family-change',
          },
          {
            orgId: ids.org,
            enrollmentId: ids.enrollment,
            kind: 'tutor',
            effectiveFrom: new Date('2027-01-10T00:00:00Z'),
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

  it('recalculates a draft pay-after bill when a billed lesson is cancelled (TASK-015)', () =>
    inRollback(async (service, tx, ids) => {
      await tx.tutoringPaymentOptionChange.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          fromOption: 'lesson_credit',
          toOption: 'pay_after',
          effectiveFrom: new Date('2027-01-01T00:00:00Z'),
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
          periodMonth: new Date('2027-01-01T00:00:00Z'),
          subtotalMinor: 9000n,
          totalDueMinor: 9000n,
          generationKey: `bill:${account.id}:2027-01-01`,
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
          effectiveFrom: new Date('2027-01-01T00:00:00Z'),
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
            periodMonth: new Date('2027-01-01T00:00:00Z'),
            subtotalMinor: subtotal,
            totalDueMinor: subtotal,
            generationKey: `bill:${accountId}:2027-01-01`,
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
          effectiveFrom: new Date('2027-01-10T00:00:00Z'),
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
});

type Fixture = Awaited<ReturnType<typeof seed>>;

async function completion(
  tx: Prisma.TransactionClient,
  ids: Fixture,
  profileId: string,
  role: 'child' | 'educator',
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
        billingDate: '2027-01-05',
        snapshot: {
          lessonDate: '2027-01-05',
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
    values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2026-12-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', 'USD', '2026-12-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', 'USD', '2026-12-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra')`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${FIRST}, ${minutesAfter(FIRST, 60)}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, kind, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
      status, expires_at, resolved_at, created_by_kind, created_by_account_id)
    values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', 'recurring', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
      'confirmed', now() + interval '1 hour', now(), 'staff', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, kind, billing_family_id, learner_profile_id, tutor_profile_id,
      subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
      confirmation_method, classroom_id, provisioning_status, provisioned_at)
    values (${ids.enrollment}::uuid, ${ids.org}::uuid, ${ids.hold}::uuid, 'recurring', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
      ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', '2027-01-01',
      ${JSON.stringify(policy)}::jsonb, ${JSON.stringify(quote)}::jsonb, 'stripe', 'credit_payment',
      ${ids.classroom}::uuid, 'provisioned', now())`;
  return ids;
}
