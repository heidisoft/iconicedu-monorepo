/**
 * Posts lesson outcomes against a real Postgres with the Supabase migrations
 * applied (TASK-005). Opt in with a disposable local database:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest lesson-charges.db
 *
 * Each test runs in one transaction that is rolled back after the deferred
 * ledger invariants are forced to run.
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
import { LessonChargesService } from './lesson-charges.service';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

const FIRST = new Date('2027-01-05T17:00:00.000Z');
const SECOND = new Date('2027-01-12T17:00:00.000Z');
const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

describeDb('lesson charges (database)', () => {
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
          // The service opens its own transactions; inside the test they join this one.
          const scoped = new Proxy(tx, {
            get: (target, key) =>
              key === '$transaction'
                ? (fn: (inner: Prisma.TransactionClient) => unknown) => fn(target)
                : Reflect.get(target, key),
          });
          const service = new LessonChargesService(scoped as unknown as PrismaService);
          service.useOccurrenceLookup(async (_org, _schedule, start) => ({
            endAt: minutesAfter(start, 60),
          }));
          await run(service, tx, ids);
          await tx.$executeRaw`set constraints all immediate`;
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('uses a lesson’s reserved credit once it is confirmed, then reverses on a later dispute and releases on a staff decision', () =>
    inRollback(async (service, tx, ids) => {
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      const lesson = {
        enrollmentId: ids.enrollment,
        occurrenceKey: FIRST,
        learnerProfileId: ids.learner,
      };
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'purchase',
        operation: { type: 'purchase', amountMinor: 4500 },
        actor: { kind: 'stripe', id: null },
      });
      await postLedgerOperation(tx, {
        orgId: ids.org,
        billingAccountId: account.id,
        operationKey: 'reserve',
        operation: { type: 'reservation', amountMinor: 4500 },
        lesson,
        actor: { kind: 'stripe', id: null },
      });

      // Both participants confirm; the undo window has passed.
      const confirmedAt = minutesAfter(FIRST, 65);
      await completion(tx, ids, ids.learner, 'child', FIRST, 'confirmed', confirmedAt);
      await completion(tx, ids, ids.tutor, 'educator', FIRST, 'confirmed', confirmedAt);
      const now = minutesAfter(FIRST, 120);

      await expect(service.sweep(now)).resolves.toEqual({
        due: 1,
        changed: 1,
        failed: 0,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_reserved: 0,
        recognized: 4500,
      });
      const [charge] = await tx.lessonCharge.findMany({ where: { orgId: ids.org } });
      expect(charge).toMatchObject({
        version: 1,
        outcome: 'billable',
        paymentOption: 'lesson_credit',
        familyPriceMinor: 4500n,
        tutorPayMinor: 4000n,
        marginMinor: 500n,
        creditUsedMinor: 4500n,
        owedMinor: 0n,
      });
      // Nothing changed, so nothing is due again.
      await expect(service.sweep(now)).resolves.toEqual({
        due: 0,
        changed: 0,
        failed: 0,
      });

      // The family disputes after the tutor confirmed: the charge is reversed.
      const disputedAt = minutesAfter(FIRST, 130);
      await tx.$executeRaw`
        update public.class_session_completions
           set status = 'disputed', dispute_category = 'teacher_absent',
               disputed_at = ${disputedAt}, updated_at = ${disputedAt}
         where org_id = ${ids.org}::uuid and profile_id = ${ids.learner}::uuid
      `;
      const later = minutesAfter(FIRST, 135);
      await expect(service.sweep(later)).resolves.toMatchObject({ due: 1, changed: 1 });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_reserved: 4500,
        recognized: 0,
      });
      expect(
        await tx.lessonBillingState.findFirstOrThrow({ where: { orgId: ids.org } }),
      ).toMatchObject({ status: 'on_hold', currentVersion: 2 });

      // Staff decide the tutor was absent; it posts after the undo window.
      await tx.lessonBillingResolution.create({
        data: {
          orgId: ids.org,
          enrollmentId: ids.enrollment,
          occurrenceKey: FIRST,
          decision: 'teacher_absent',
          actorAccountId: ids.staff,
          reason: 'Tutor did not join',
          createdAt: minutesAfter(FIRST, 140),
        },
      });
      await expect(service.sweep(minutesAfter(FIRST, 143))).resolves.toMatchObject({
        changed: 1,
      });
      expect(await readBalances(tx, account.id)).toMatchObject({
        paid_available: 4500,
        paid_reserved: 0,
        recognized: 0,
      });
      const versions = await tx.lessonCharge.findMany({
        where: { orgId: ids.org },
        orderBy: { version: 'asc' },
      });
      expect(versions.map((row) => row.outcome)).toEqual([
        'billable',
        'reversed',
        'not_billable',
      ]);
    }));

  it('prices a lesson beyond the quote from the settings locked at booking and records what credit cannot cover as owed', () =>
    inRollback(async (service, tx, ids) => {
      const confirmedAt = minutesAfter(SECOND, 65);
      await completion(
        tx,
        ids,
        ids.tutor,
        'educator',
        SECOND,
        'auto_confirmed',
        confirmedAt,
      );
      await service.sweep(minutesAfter(SECOND, 120));
      const charge = await tx.lessonCharge.findFirstOrThrow({
        where: { orgId: ids.org },
      });
      expect(charge).toMatchObject({
        outcome: 'billable',
        familyPriceMinor: 4500n,
        tutorPayMinor: 4000n,
        creditUsedMinor: 0n,
        owedMinor: 4500n,
        pricing: expect.objectContaining({ source: 'effective_settings' }),
      });
      const account = await ensureBillingAccount(tx, {
        orgId: ids.org,
        familyId: ids.family,
        currency: 'USD',
      });
      expect(
        await readLessonReservation(tx, {
          orgId: ids.org,
          billingAccountId: account.id,
          enrollmentId: ids.enrollment,
          occurrenceKey: SECOND,
        }),
      ).toEqual({ paidMinor: 0, promoMinor: 0 });
    }));

  it('never charges lessons from before billing started', () =>
    inRollback(async (service, tx, ids) => {
      const before = new Date('2026-12-29T17:00:00.000Z');
      await completion(
        tx,
        ids,
        ids.tutor,
        'educator',
        before,
        'confirmed',
        minutesAfter(before, 65),
      );
      await service.sweep(minutesAfter(before, 120));
      expect(await tx.lessonCharge.count({ where: { orgId: ids.org } })).toBe(0);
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
  const policy = { billingTimezone: 'UTC', baseMinutes: 60, noShowBillable: true };
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Lesson charge spec', ${'lesson-charge-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid), (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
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
