/**
 * Shared fixture for database specs that start from an existing classroom
 * (TASK-041, TASK-042, the first monthly cycle end-to-end specs). It seeds an
 * organization with one tutor, one learner and their guardian's family, a
 * priced subject, billing settings and an active classroom with a weekly
 * schedule and a primary channel, but no enrollment: activation creates it.
 *
 * Every spec runs inside one transaction that is rolled back, so nothing is
 * left behind; services that open their own transactions join it through the
 * proxied client.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';

export type Tx = Prisma.TransactionClient;

export class Rollback extends Error {}

export const minutesAfter = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * 60_000);

/** A client whose `$transaction` runs inside the spec's own transaction. */
export function scopedClient(tx: Tx) {
  return new Proxy(tx, {
    get: (target, key) =>
      key === '$transaction'
        ? (fn: (inner: Tx) => unknown) => fn(target)
        : Reflect.get(target, key),
  }) as unknown as PrismaService;
}

/** The schedule expansion as a fixed list of lesson starts. */
export function fixedOccurrences(starts: readonly Date[], lessonMinutes = 60) {
  return async (_org: string, scheduleIds: string[], from: Date, to: Date) =>
    starts
      .filter((start) => start >= from && start < to)
      .map((start) => ({
        scheduleId: scheduleIds[0]!,
        occurrenceKey: start,
        startAt: start,
        endAt: minutesAfter(start, lessonMinutes),
      }));
}

export type ExistingClassroom = Awaited<ReturnType<typeof seedExistingClassroom>>;

export async function seedExistingClassroom(
  tx: Tx,
  options: {
    firstLessonAt: Date;
    timezone?: string;
    defaultPaymentOption?: 'lesson_credit' | 'pay_after';
    currency?: string;
  },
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
    classroom: randomUUID(),
    schedule: randomUUID(),
    channel: randomUUID(),
  };
  const timezone = options.timezone ?? 'UTC';
  const currency = options.currency ?? 'USD';
  const option = options.defaultPaymentOption ?? 'lesson_credit';
  const first = options.firstLessonAt;
  await tx.$executeRaw`insert into auth.users (id, email) values (${ids.guardianAuth}::uuid, ${ids.guardianAuth + '@example.invalid'})`;
  await tx.$executeRaw`insert into public.orgs (id, name, slug) values (${ids.org}::uuid, 'Existing classroom spec', ${'existing-classroom-spec-' + ids.org})`;
  await tx.$executeRaw`insert into public.families (id, org_id, display_name) values (${ids.family}::uuid, ${ids.org}::uuid, 'Family')`;
  await tx.$executeRaw`insert into public.accounts (id, org_id) values (${ids.staff}::uuid, ${ids.org}::uuid),
    (${ids.tutorAccount}::uuid, ${ids.org}::uuid), (${ids.learnerAccount}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.accounts (id, org_id, auth_user_id, status, email)
    values (${ids.guardian}::uuid, ${ids.org}::uuid, ${ids.guardianAuth}::uuid, 'active', ${'guardian-' + ids.org + '@example.invalid'})`;
  await tx.$executeRaw`insert into public.profiles (id, org_id, account_id, kind) values
    (${ids.tutor}::uuid, ${ids.org}::uuid, ${ids.tutorAccount}::uuid, 'educator'),
    (${ids.learner}::uuid, ${ids.org}::uuid, ${ids.learnerAccount}::uuid, 'child'),
    (${ids.guardianProfile}::uuid, ${ids.org}::uuid, ${ids.guardian}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.family_links (org_id, family_id, guardian_account_id, child_account_id, relation)
    values (${ids.org}::uuid, ${ids.family}::uuid, ${ids.guardian}::uuid, ${ids.learnerAccount}::uuid, 'guardian')`;
  await tx.$executeRaw`insert into public.educator_profiles (profile_id, org_id) values (${ids.tutor}::uuid, ${ids.org}::uuid)`;
  await tx.$executeRaw`insert into public.child_profiles (profile_id, org_id) values (${ids.learner}::uuid, ${ids.org}::uuid)
    on conflict do nothing`;
  await tx.$executeRaw`insert into public.child_profile_grade_level (org_id, profile_id, grade_id)
    values (${ids.org}::uuid, ${ids.learner}::uuid, 'grade_6')`;
  await tx.$executeRaw`insert into public.org_subject_catalog (id, org_id, subject, subject_key) values (${ids.subject}::uuid, ${ids.org}::uuid, 'Algebra', 'algebra')`;
  await tx.$executeRaw`insert into public.tutoring_class_offerings (org_id, subject_id, effective_from, duration_minutes, base_minutes,
      default_payment_option, allowed_first_purchases, default_first_purchase, created_by_account_id)
    values (${ids.org}::uuid, ${ids.subject}::uuid, '2026-01-01', 60, 60, ${option}, array['first_lesson'], 'first_lesson', ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.org_classroom_defaults (org_id, meeting_provider)
    values (${ids.org}::uuid, 'daily')`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, subject_id, kind, currency, effective_from, amount)
    values (${ids.org}::uuid, ${ids.subject}::uuid, 'subject_rate', ${currency}, '2026-01-01', 4000)`;
  await tx.$executeRaw`insert into public.tutoring_pricing_settings (org_id, kind, currency, effective_from, amount, margin_unit)
    values (${ids.org}::uuid, 'organization_margin', ${currency}, '2026-01-01', 500, 'fixed')`;
  await tx.$executeRaw`insert into public.org_billing_settings (org_id, effective_from, currency, billing_timezone, created_by_account_id)
    values (${ids.org}::uuid, '2026-01-01', ${currency}, ${timezone}, ${ids.staff}::uuid)`;
  await tx.$executeRaw`insert into public.learning_spaces (id, org_id, kind, title, subject)
    values (${ids.classroom}::uuid, ${ids.org}::uuid, 'one_on_one', 'Algebra with Sam', 'Algebra')`;
  await tx.$executeRaw`insert into public.learning_space_participants (org_id, learning_space_id, profile_id)
    values (${ids.org}::uuid, ${ids.classroom}::uuid, ${ids.tutor}::uuid), (${ids.org}::uuid, ${ids.classroom}::uuid, ${ids.learner}::uuid)`;
  await tx.$executeRaw`insert into public.class_schedules (id, org_id, title, start_at, end_at, timezone, visibility, source_kind, source_learning_space_id)
    values (${ids.schedule}::uuid, ${ids.org}::uuid, 'Algebra', ${first}, ${minutesAfter(first, 60)}, ${timezone}, 'class-members', 'class_session', ${ids.classroom}::uuid)`;
  await tx.$executeRaw`insert into public.channels (id, org_id, kind, topic, visibility, purpose)
    values (${ids.channel}::uuid, ${ids.org}::uuid, 'channel', 'Algebra', 'private', 'learning-space')`;
  await tx.$executeRaw`insert into public.learning_space_channels (org_id, learning_space_id, channel_id, is_primary)
    values (${ids.org}::uuid, ${ids.classroom}::uuid, ${ids.channel}::uuid, true)`;
  return ids;
}

/** Both participants confirm a lesson, as the completion prompts do after it ends. */
export async function confirmLesson(
  tx: Tx,
  ids: ExistingClassroom,
  occurrenceKey: Date,
  resolvedAt = minutesAfter(occurrenceKey, 65),
) {
  for (const [profileId, role] of [
    [ids.learner, 'child'],
    [ids.tutor, 'educator'],
  ] as const) {
    await tx.$executeRaw`
      insert into public.class_session_completions
        (org_id, schedule_id, occurrence_key, profile_id, role, status, session_end_at,
         expires_at, resolved_at, confirmed_at, updated_at)
      values (${ids.org}::uuid, ${ids.schedule}::uuid, ${occurrenceKey}, ${profileId}::uuid,
              ${role}::public.class_schedule_participant_role,
              'confirmed'::public.class_session_completion_status,
              ${minutesAfter(occurrenceKey, 60)}, ${minutesAfter(occurrenceKey, 60 + 3 * 24 * 60)},
              ${resolvedAt}, ${resolvedAt}, ${resolvedAt})
    `;
  }
}

/** Billing notices queued for the organization, oldest first. */
export async function billingNotices(tx: Tx, orgId: string) {
  const rows = await tx.$queryRaw<Array<{ dedupeKey: string; verb: string }>>`
    select dedupe_key as "dedupeKey", payload ->> 'verb' as verb from public.event_outbox
     where org_id = ${orgId}::uuid and event_kind = 'billing_notice'
     order by created_at, dedupe_key
  `;
  return rows;
}

/**
 * Ledger invariants a whole account must keep: every posting balances, no
 * available or reserved bucket is negative, and no funded posting is allocated
 * beyond what it funded. The database enforces these too (deferred); reading
 * them here makes a failure point at the step that broke them.
 */
export async function ledgerInvariants(tx: Tx, billingAccountId: string) {
  const unbalanced = await tx.$queryRaw<Array<{ postingId: string }>>`
    select posting_id as "postingId" from public.billing_ledger_lines
     where billing_account_id = ${billingAccountId}::uuid
     group by posting_id having sum(amount) <> 0
  `;
  const negative = await tx.$queryRaw<Array<{ bucket: string }>>`
    select bucket from public.billing_ledger_lines
     where billing_account_id = ${billingAccountId}::uuid
       and bucket in ('paid_available', 'paid_reserved', 'promo_available', 'promo_reserved')
     group by bucket having sum(amount) < 0
  `;
  const overAllocated = await tx.$queryRaw<Array<{ sourceId: string }>>`
    select allocation.source_posting_id as "sourceId"
      from public.billing_credit_allocations allocation
     where allocation.billing_account_id = ${billingAccountId}::uuid
     group by allocation.source_posting_id
    having sum(allocation.amount) > (
      select coalesce(sum(line.amount), 0) from public.billing_ledger_lines line
       where line.posting_id = allocation.source_posting_id
         and line.bucket in ('paid_available', 'promo_available') and line.amount > 0
    )
  `;
  return { unbalanced, negative, overAllocated };
}
