/**
 * The reports' queries against a real Postgres with the Supabase migrations
 * applied. Everything runs in a transaction that is rolled back. Opt in with:
 *
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter api exec jest reports.db
 */
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { ORG_PERMISSION_KEYS, REPORT_IDS } from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { BillingStaffAreaService } from '@iconicedu/api/modules/billing/billing-staff-area.service';
import { ensureBillingAccount } from '@iconicedu/api/modules/billing/credit-ledger.repository';
import { ReportsService } from './reports.service';

// ADR-040 §8: every add-on on, unless a test switches one off.
jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  requireOrgPermission: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/flags/feature-flags', () => ({
  evaluateApiBooleanFlag: async () => true,
}));

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

class Rollback extends Error {}

const NOW = new Date('2026-12-16T15:00:00Z');
const DAYS = { from: '2026-12-01', to: '2026-12-16' };

describeDb('reports (database)', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    jest
      .mocked(requireOrgPermission)
      .mockResolvedValue({ permissions: [...ORG_PERMISSION_KEYS] } as never);
  });
  afterAll(() => prisma.$disconnect());

  async function seedOrg(tx: Prisma.TransactionClient, name: string) {
    const ids = Object.fromEntries(
      ['org', 'staff', 'family', 'tutor', 'tutorAccount', 'learner', 'learnerAccount']
        .concat(['guardian', 'guardianAccount', 'subject', 'offering', 'classroom'])
        .concat(['schedule', 'hold', 'enrollment', 'channel', 'live', 'staffProfile'])
        .map((key) => [key, randomUUID()]),
    ) as Record<string, string>;
    const joined = new Date('2026-12-02T12:00:00Z');
    await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, ${name}, ${'reports-spec-' + ids.org})`;
    await tx.$executeRaw`insert into public.families (id, org_id, display_name, created_at) values (${ids.family}::uuid, ${ids.org}::uuid, ${name + ' family'}, ${joined})`;
    await tx.$executeRaw`insert into public.accounts (id, org_id, status) values
      (${ids.staff}::uuid, ${ids.org}::uuid, 'active'), (${ids.tutorAccount}::uuid, ${ids.org}::uuid, 'active'),
      (${ids.learnerAccount}::uuid, ${ids.org}::uuid, 'active'), (${ids.guardianAccount}::uuid, ${ids.org}::uuid, 'active')`;
    await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name, country_name, created_at) values
      (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator', ${name + ' tutor'}, null, '2026-01-01'),
      (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child', ${name + ' student'}, null, ${joined}),
      (${ids.guardian}::uuid, ${ids.org}::uuid, ${ids.guardianAccount}::uuid, 'guardian', ${name + ' parent'}, 'Canada', ${joined})`;
    await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
      values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardianAccount}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
    await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
    await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
      values (${ids.org}::uuid, '2026-01-01', 'USD', 'America/New_York', ${ids.staff}::uuid)`;
    await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
    await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title, subject)
      values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', ${name + ' room'}, 'Algebra')`;

    // Two sessions: one on the local evening of 8 December (9 December in UTC), one disputed.
    const evening = new Date('2026-12-09T01:00:00Z');
    await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, visibility, source_kind, source_learning_space_id)
      values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${evening}, '2026-12-09T02:00:00Z', 'class-members', 'class_session', ${ids.classroom}::uuid)`;
    await tx.$executeRaw`insert into public.class_schedule_participants (org_id, schedule_id, profile_id, role)
      values (${ids.org}::uuid, ${ids.schedule}::uuid, ${ids.tutor}::uuid, 'educator'), (${ids.org}::uuid, ${ids.schedule}::uuid, ${ids.learner}::uuid, 'child')`;
    const complete = (key: Date, profile: string, role: string, status: string) =>
      tx.$executeRaw`insert into public.class_session_completions
          (org_id, schedule_id, occurrence_key, profile_id, role, status, learning_space_id, session_end_at, expires_at, rating, dispute_category)
        values (${ids.org}::uuid, ${ids.schedule}::uuid, ${key}, ${profile}::uuid, ${role}::public.class_schedule_participant_role,
                ${status}::public.class_session_completion_status, ${ids.classroom}::uuid, ${new Date(key.getTime() + 3_600_000)},
                ${new Date(key.getTime() + 7_200_000)}, ${role === 'guardian' && status === 'confirmed' ? 4 : null}::int2,
                ${status === 'disputed' ? 'student_absent' : null})`;
    await complete(evening, ids.tutor!, 'educator', 'pending');
    await complete(evening, ids.guardian!, 'guardian', 'confirmed');
    await complete(new Date('2026-12-10T15:00:00Z'), ids.tutor!, 'educator', 'disputed');

    await tx.$executeRaw`insert into public.channels (id, org_id, kind, topic, visibility, purpose, status, created_by_profile_id)
      values (${ids.channel}::uuid, ${ids.org}::uuid, 'channel', 'Algebra', 'private', 'learning-space', 'active', ${ids.tutor}::uuid)`;
    await tx.$executeRaw`insert into public.channel_live_sessions (id, org_id, channel_id, provider, session_scope_key, status, started_at, ended_at, started_by_profile_id, join_path)
      values (${ids.live}::uuid, ${ids.org}::uuid, ${ids.channel}::uuid, 'zoom', 'spec', 'ended', ${evening}, '2026-12-09T02:00:00Z', ${ids.tutor}::uuid, '/join')`;
    await tx.$executeRaw`insert into public.channel_live_session_participants (org_id, live_session_id, channel_id, profile_id, expected_to_attend, attendance_status)
      values (${ids.org}::uuid, ${ids.live}::uuid, ${ids.channel}::uuid, ${ids.learner}::uuid, true, 'attended'),
             (${ids.org}::uuid, ${ids.live}::uuid, ${ids.channel}::uuid, ${ids.tutor}::uuid, true, 'no_show')`;

    await tx.$executeRaw`insert into public.tutoring_class_offerings (id, org_id, subject_id, effective_from, duration_minutes, base_minutes,
        default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
      values (${ids.offering}::uuid, ${ids.org}::uuid, ${ids.subject}::uuid, '2026-01-01', 60, 60, 'lesson_credit', array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
    await tx.$executeRaw`insert into public.booking_holds (id, org_id, operation_key, billing_family_id, learner_profile_id, tutor_profile_id,
        subject_id, offering_id, payment_option, first_purchase, weekday, tutor_local_time, tutor_timezone, currency, quote_version, quote,
        status, expires_at, created_at, resolved_at, created_by_kind, created_by_account_id)
      values (${ids.hold}::uuid, ${ids.org}::uuid, 'hold', ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
        ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', 'TU', '17:00', 'UTC', 'USD', ${'a'.repeat(64)}, '{}',
        'confirmed', ${joined}::timestamptz + interval '1 hour', ${joined}, ${joined}, 'staff', ${ids.staff}::uuid)`;
    await tx.$executeRaw`insert into public.tutoring_enrollments (id, org_id, hold_id, billing_family_id, learner_profile_id, tutor_profile_id,
        subject_id, offering_id, payment_option, first_purchase, billing_start_date, policy_snapshot, quote, confirmed_by_kind,
        confirmation_method, classroom_id, provisioning_status, provisioned_at, created_at)
      values (${ids.enrollment}::uuid, ${ids.org}::uuid, ${ids.hold}::uuid, ${ids.family}::uuid, ${ids.learner}::uuid, ${ids.tutor}::uuid,
        ${ids.subject}::uuid, ${ids.offering}::uuid, 'lesson_credit', 'first_lesson', '2026-12-02', '{}', '{}', 'stripe', 'credit_payment',
        ${ids.classroom}::uuid, 'provisioned', now(), ${joined})`;
    await tx.$executeRaw`insert into public.tutoring_lesson_changes (org_id, enrollment_id, schedule_id, occurrence_key, kind, cancellation, policy_snapshot,
        scheduled_start_at, scheduled_end_at, reserved_again_minor, reason, actor_account_id, operation_key, created_at,
        allowance_month, allowance_number, tutor_share_profile_id, tutor_share_minor, tutor_share_currency, tutor_share_on)
      values (${ids.org}::uuid, ${ids.enrollment}::uuid, ${ids.schedule}::uuid, '2026-12-11T15:00:00Z', 'cancellation', 'family_late', '{}',
        '2026-12-11T15:00:00Z', '2026-12-11T16:00:00Z', 0, 'Ill', ${ids.staff}::uuid, 'cancel-key-1', '2026-12-11T10:00:00Z',
        '2026-12-01', 1, ${ids.tutor}::uuid, 500, 'USD', '2026-12-11')`;

    const account = await ensureBillingAccount(tx, {
      orgId: ids.org!,
      familyId: ids.family!,
      currency: 'USD',
    });
    // Two versions of one charge: only the later price counts.
    for (const [version, price, pay] of [
      [1, 9900, 9000],
      [2, 5000, 3000],
    ])
      await tx.$executeRaw`insert into public.lesson_charges (org_id, enrollment_id, occurrence_key, version, schedule_id, learner_profile_id,
          tutor_profile_id, classroom_id, billing_family_id, billing_account_id, currency, billing_date, payment_option, outcome,
          scheduled_minutes, charge_minutes, cover_up_minutes, family_price_minor, tutor_pay_minor, margin_minor, pricing,
          credit_used_minor, owed_minor, inputs_fingerprint, actor_kind)
        values (${ids.org}::uuid, ${ids.enrollment}::uuid, ${evening}, ${version}::int, ${ids.schedule}::uuid, ${ids.learner}::uuid,
          ${ids.tutor}::uuid, ${ids.classroom}::uuid, ${ids.family}::uuid, ${account.id}::uuid, 'USD', '2026-12-08', 'lesson_credit', 'billable',
          60, 60, 0, ${price}::bigint, ${pay}::bigint, ${price! - pay!}::bigint, '{}', 0, ${price}::bigint, ${String(version).repeat(64)}, 'system')`;
    await tx.$executeRaw`insert into public.family_payments
        (org_id, billing_account_id, currency, provider, origin, quote_version, amount_minor, status, paid_at, external_reference)
      values (${ids.org}::uuid, ${account.id}::uuid, 'USD', 'manual', 'staff_record', ${'b'.repeat(64)}, 3000, 'paid', '2026-12-03T10:00:00Z', 'REF-1')`;

    // A lead from 4 December: one question before (answered in 10 hours), one after (in 2).
    await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind, display_name)
      values (${ids.staffProfile}::uuid, ${ids.org}::uuid, ${ids.staff}::uuid, 'staff', ${name + ' lead'})`;
    await tx.$executeRaw`insert into public.user_roles (org_id, account_id, role_key)
      values (${ids.org}::uuid, ${ids.staff}::uuid, 'staff')`;
    await tx.$executeRaw`insert into public.support_requests (org_id, channel_id, requester_profile_id, created_at, first_response_at, category)
      values (${ids.org}::uuid, ${ids.channel}::uuid, ${ids.guardian}::uuid, '2026-12-03T12:00:00Z', '2026-12-03T22:00:00Z', 'general'),
             (${ids.org}::uuid, ${ids.channel}::uuid, ${ids.guardian}::uuid, '2026-12-05T12:00:00Z', '2026-12-05T14:00:00Z', 'general'),
             (${ids.org}::uuid, ${ids.channel}::uuid, ${ids.guardian}::uuid, '2026-12-06T12:00:00Z', null, 'confidential'),
             (${ids.org}::uuid, ${ids.channel}::uuid, ${ids.tutor}::uuid, '2026-12-06T12:00:00Z', null, 'general')`;
    await tx.$executeRaw`insert into public.staff_assignments (org_id, staff_profile_id, role, family_id, created_at)
      values (${ids.org}::uuid, ${ids.staffProfile}::uuid, 'lead', ${ids.family}::uuid, '2026-12-04T00:00:00Z')`;

    const test = randomUUID();
    const delivery = randomUUID();
    const attempt = randomUUID();
    await tx.$executeRaw`insert into public.assessment_tests (id, org_id, title, mode, created_by) values (${test}::uuid, ${ids.org}::uuid, 'Placement', 'fixed', ${ids.tutor}::uuid)`;
    await tx.$executeRaw`insert into public.assessment_deliveries (id, org_id, test_id, title, access_type, created_by)
      values (${delivery}::uuid, ${ids.org}::uuid, ${test}::uuid, 'Placement', 'specific_profiles', ${ids.tutor}::uuid)`;
    await tx.$executeRaw`insert into public.assessment_sessions (id, delivery_id, profile_id, status, started_at, submitted_at)
      values (${attempt}::uuid, ${delivery}::uuid, ${ids.learner}::uuid, 'completed', '2026-12-05T10:00:00Z', '2026-12-05T11:00:00Z')`;
    await tx.$executeRaw`insert into public.assessment_results (session_id, delivery_id, profile_id, total_score, max_score, percentage, passed, needs_manual_grading, completed_at)
      values (${attempt}::uuid, ${delivery}::uuid, ${ids.learner}::uuid, 8, 10, 80, true, false, '2026-12-05T11:00:00Z')`;
    return ids;
  }

  it('answers every report from one organization’s own records', async () => {
    await expect(
      prisma.$transaction(
        async (tx) => {
          const ids = await seedOrg(tx, 'Rivera');
          await seedOrg(tx, 'Elsewhere');
          const service = new ReportsService(
            tx as never,
            new BillingStaffAreaService(tx as never, {} as never, {} as never),
          );
          const reports = Object.fromEntries(
            await Promise.all(
              REPORT_IDS.map(async (id) => [
                id,
                await service.get('auth', ids.org!, id, DAYS, NOW),
              ]),
            ),
          ) as Record<string, Awaited<ReturnType<ReportsService['get']>>>;
          const values = (id: string) =>
            Object.fromEntries(
              reports[id]!.metrics.map(({ key, value }) => [key, value]),
            );

          expect(JSON.stringify(reports)).not.toContain('Elsewhere');
          expect(values('overview')).toEqual({
            completed: 1,
            hours: 1,
            active_students: 1,
            new_students: 1,
            active_tutors: 1,
            rating: 4,
            collected: 3000,
            revenue: 5000,
          });
          // The evening session belongs to the local day, not the UTC one.
          expect(reports.sessions!.tables[0]!.rows).toEqual([
            ['Rivera room', 'Algebra', 1, 0, 1, 1, 4, '2026-12-10'],
          ]);
          expect(reports.sessions!.charts[1]).toMatchObject({
            cells: expect.arrayContaining([{ day: 1, hour: 20, value: 1 }]),
          });
          // Only students count towards attendance.
          expect(values('sessions').attendance_rate).toBe(100);
          expect(reports.people!.tables[0]!.rows).toEqual([
            ['Rivera student', 'Rivera family', 1, 1, '2026-12-08', '2026-12-02'],
          ]);
          expect(values('enrollments')).toMatchObject({
            active: 1,
            new: 1,
            booking_rate: 100,
            cancellations: 1,
          });
          expect(reports.tutors!.tables[0]!.rows[0]!.slice(0, 5)).toEqual([
            'Rivera tutor',
            1,
            1,
            1,
            4,
          ]);
          expect(values('learning')).toMatchObject({
            submitted: 1,
            score: 80,
            passed: 100,
          });
          expect(values('finance')).toMatchObject({
            collected: 3000,
            revenue: 5000,
            // The current charge version, and the share for a forgiven cancellation.
            tutor_cost: 3500,
            margin: 1500,
            overdue: 5000,
          });
          expect(reports.finance!.tables[1]!.rows[0]![0]).toBe('Rivera family');
          // Tutors and confidential questions are left out.
          expect(values('staff')).toMatchObject({
            families_with_lead: 1,
            needs_lead: 0,
            questions: 2,
            answered_in_day: 100,
            first_reply_lead: 2,
            first_reply_no_lead: 10,
          });
          expect(reports.staff!.tables[0]!.rows).toEqual([
            ['Rivera lead', 1, 0, 0, 0, 0, null],
          ]);
          throw new Rollback();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow(Rollback);
  });
});
