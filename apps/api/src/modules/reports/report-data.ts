import type { Prisma } from '@prisma/client';
import type { ReportInstants, ReportRange } from './report-range';

/**
 * What the reports read. Each query returns narrow rows for one organization, over
 * the chosen period and the one before it; the report files do the sums. Nothing
 * here checks permissions: `ReportsService` does, before it calls any of these.
 */
export type ReportDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface ReportScope {
  orgId: string;
  timezone: string;
  range: ReportRange;
  instants: ReportInstants;
  /** Today, in the org's time zone. */
  today: string;
}

const num = (value: bigint | number | null | undefined) => Number(value ?? 0);

// --- Sessions -------------------------------------------------------------------

export interface SessionRow {
  /** The day the session ended. */
  date: string;
  /** 0 = Monday, by when it started. */
  weekday: number;
  hour: number;
  outcome: 'completed' | 'disputed' | 'awaiting';
  disputeCategory: string | null;
  minutes: number;
  rating: number | null;
  classroomId: string | null;
  classroom: string | null;
  subject: string | null;
  tutorIds: string[];
  learnerIds: string[];
}

/**
 * One row per session that has ended. As on the completed sessions page, anyone's
 * confirmation completes it, and a staff-verified length replaces the scheduled one.
 */
export function loadSessions(db: ReportDb, scope: ReportScope): Promise<SessionRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<SessionRow[]>`
    with occurrence as (
      select completion.schedule_id, completion.occurrence_key,
             max(completion.session_end_at) as ended_at,
             (array_agg(completion.learning_space_id)
               filter (where completion.learning_space_id is not null))[1] as classroom_id,
             max(completion.session_title) as title,
             case when bool_or(completion.status in ('confirmed', 'auto_confirmed')) then 'completed'
                  when bool_or(completion.status = 'disputed') then 'disputed'
                  else 'awaiting' end as outcome,
             min(completion.dispute_category) filter (where completion.status = 'disputed')
               as dispute_category,
             max(completion.verified_minutes) as verified_minutes,
             avg(completion.rating) as rating,
             array_agg(distinct completion.profile_id)
               filter (where completion.role = 'educator') as tutor_ids
        from public.class_session_completions completion
       where completion.org_id = ${orgId}::uuid and completion.deleted_at is null
         and completion.session_end_at >= ${instants.previousFrom}
         and completion.session_end_at < ${instants.until}
       group by completion.schedule_id, completion.occurrence_key
    )
    select to_char(occurrence.ended_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           extract(isodow from occurrence.occurrence_key at time zone ${timezone}::text)::int - 1 as weekday,
           extract(hour from occurrence.occurrence_key at time zone ${timezone}::text)::int as hour,
           occurrence.outcome, occurrence.dispute_category as "disputeCategory",
           coalesce(occurrence.verified_minutes, greatest(0,
             extract(epoch from occurrence.ended_at - occurrence.occurrence_key) / 60))::float8 as minutes,
           occurrence.rating::float8 as rating,
           space.id as "classroomId", coalesce(space.title, occurrence.title) as classroom,
           nullif(btrim(space.subject), '') as subject,
           coalesce(occurrence.tutor_ids, array(
             select distinct person.profile_id from public.class_schedule_participants person
              where person.org_id = ${orgId}::uuid and person.schedule_id = occurrence.schedule_id
                and person.role = 'educator' and person.deleted_at is null)) as "tutorIds",
           array(
             select distinct person.profile_id from public.class_schedule_participants person
              where person.org_id = ${orgId}::uuid and person.schedule_id = occurrence.schedule_id
                and person.role = 'child' and person.deleted_at is null) as "learnerIds"
      from occurrence
      left join public.learning_spaces space
        on space.org_id = ${orgId}::uuid and space.id = occurrence.classroom_id`;
}

export interface AttendanceRow {
  date: string;
  status: 'full' | 'partial' | 'no_show' | 'excused';
}

/**
 * Students expected in a live session, and how it went, once the session's
 * attendance was worked out. `attended` is a join with no length judged yet.
 */
export function loadAttendance(
  db: ReportDb,
  scope: ReportScope,
): Promise<AttendanceRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<AttendanceRow[]>`
    select to_char(session.started_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           case when person.attendance_status = 'attended' then 'full'
                else person.attendance_status end as status
      from public.channel_live_session_participants person
      join public.channel_live_sessions session
        on session.org_id = person.org_id and session.id = person.live_session_id
      join public.profiles profile on profile.id = person.profile_id and profile.kind = 'child'
     where person.org_id = ${orgId}::uuid and person.deleted_at is null
       and session.deleted_at is null and session.status = 'ended'
       and person.expected_to_attend
       and person.attendance_status in ('attended', 'full', 'partial', 'no_show', 'excused')
       and session.started_at >= ${instants.previousFrom} and session.started_at < ${instants.until}`;
}

// --- People -----------------------------------------------------------------------

export interface PersonRow {
  profileId: string;
  kind: 'child' | 'guardian' | 'educator';
  name: string | null;
  status: string;
  joined: string;
  country: string | null;
  family: string | null;
  grade: string | null;
}

/** Everyone in the organization now, so sign-ups since deleted are not counted. */
export function loadPeople(db: ReportDb, scope: ReportScope): Promise<PersonRow[]> {
  const { orgId, timezone } = scope;
  return db.$queryRaw<PersonRow[]>`
    select profile.id as "profileId", profile.kind::text as kind,
           coalesce(nullif(btrim(profile.display_name), ''),
                    nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), '')) as name,
           account.status::text as status,
           to_char(profile.created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as joined,
           nullif(btrim(profile.country_name), '') as country,
           (select family.display_name
              from public.family_links link
              join public.families family
                on family.org_id = link.org_id and family.id = link.family_id
               and family.deleted_at is null
             where link.org_id = profile.org_id and link.deleted_at is null
               and profile.account_id in (link.child_account_id, link.guardian_account_id)
             order by link.created_at limit 1) as family,
           (select level.grade_label from public.child_profile_grade_level level
             where level.org_id = profile.org_id and level.profile_id = profile.id
               and level.deleted_at is null
             order by level.created_at desc limit 1) as grade
      from public.profiles profile
      join public.accounts account
        on account.org_id = profile.org_id and account.id = profile.account_id
     where profile.org_id = ${orgId}::uuid and profile.deleted_at is null
       and account.deleted_at is null and account.status <> 'deleted'
       and profile.kind in ('child', 'guardian', 'educator')`;
}

export async function loadFamilyDates(
  db: ReportDb,
  scope: ReportScope,
): Promise<string[]> {
  const { orgId, timezone } = scope;
  const rows = await db.$queryRaw<Array<{ joined: string }>>`
    select to_char(created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as joined
      from public.families where org_id = ${orgId}::uuid and deleted_at is null`;
  return rows.map(({ joined }) => joined);
}

// --- Enrollments --------------------------------------------------------------------

export interface EnrollmentRow {
  id: string;
  created: string;
  status: 'active' | 'paused' | 'withdrawn';
  paymentOption: 'lesson_credit' | 'pay_after';
  subjectId: string;
  subject: string | null;
  tutorId: string;
  /** The day a withdrawal took, or takes, effect. */
  ended: string | null;
}

export function loadEnrollments(
  db: ReportDb,
  scope: ReportScope,
): Promise<EnrollmentRow[]> {
  const { orgId, timezone, today } = scope;
  return db.$queryRaw<EnrollmentRow[]>`
    select enrollment.id,
           to_char(enrollment.created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as created,
           enrollment.status, enrollment.tutor_profile_id as "tutorId",
           coalesce((select change.to_option from public.tutoring_payment_option_changes change
                      where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
                        and change.effective_from <= ${today}::date
                      order by change.effective_from desc, change.created_at desc limit 1),
                    enrollment.payment_option) as "paymentOption",
           enrollment.subject_id as "subjectId", subject.subject,
           (select to_char(max(change.effective_from), 'YYYY-MM-DD')
              from public.tutoring_enrollment_changes change
             where change.org_id = enrollment.org_id and change.enrollment_id = enrollment.id
               and change.kind = 'withdrawal') as ended
      from public.tutoring_enrollments enrollment
      left join public.org_subject_catalog subject
        on subject.org_id = enrollment.org_id and subject.id = enrollment.subject_id
     where enrollment.org_id = ${orgId}::uuid`;
}

export interface BookingRow {
  date: string;
  outcome: 'confirmed' | 'expired' | 'released' | 'held';
}

/** Bookings started. A hold past its time counts as expired before the sweep marks it. */
export function loadBookings(db: ReportDb, scope: ReportScope): Promise<BookingRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<BookingRow[]>`
    select to_char(created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           case when status = 'held' and expires_at < now() then 'expired' else status end as outcome
      from public.booking_holds
     where org_id = ${orgId}::uuid and created_at >= ${instants.previousFrom}
       and created_at < ${instants.until}`;
}

export interface LessonChangeRow {
  date: string;
  kind: 'cancellation' | 'makeup';
  cancellation: 'family_on_time' | 'family_late' | 'tutor' | null;
  movedBy: 'family' | 'tutor' | 'staff' | null;
  tutorId: string;
}

export function loadLessonChanges(
  db: ReportDb,
  scope: ReportScope,
): Promise<LessonChangeRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<LessonChangeRow[]>`
    select to_char(change.created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           change.kind, change.cancellation, change.moved_by as "movedBy",
           enrollment.tutor_profile_id as "tutorId"
      from public.tutoring_lesson_changes change
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
     where change.org_id = ${orgId}::uuid and change.created_at >= ${instants.previousFrom}
       and change.created_at < ${instants.until}`;
}

// --- Learning ------------------------------------------------------------------------

export interface AttemptRow {
  testId: string;
  test: string;
  started: string | null;
  submitted: string | null;
  percentage: number | null;
  passed: boolean | null;
  needsGrading: boolean | null;
}

export function loadAttempts(db: ReportDb, scope: ReportScope): Promise<AttemptRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<AttemptRow[]>`
    select test.id as "testId", test.title as test,
           to_char(attempt.started_at at time zone ${timezone}::text, 'YYYY-MM-DD') as started,
           to_char(attempt.submitted_at at time zone ${timezone}::text, 'YYYY-MM-DD') as submitted,
           result.percentage::float8 as percentage, result.passed,
           result.needs_manual_grading as "needsGrading"
      from public.assessment_sessions attempt
      join public.assessment_deliveries delivery on delivery.id = attempt.delivery_id
      join public.assessment_tests test on test.id = delivery.test_id
      left join lateral (
        select * from public.assessment_results latest
         where latest.session_id = attempt.id order by latest.created_at desc limit 1
      ) result on true
     where delivery.org_id = ${orgId}::uuid and delivery.deleted_at is null
       and ((attempt.started_at >= ${instants.previousFrom} and attempt.started_at < ${instants.until})
         or (attempt.submitted_at >= ${instants.previousFrom} and attempt.submitted_at < ${instants.until}))`;
}

export interface SkillScoreRow {
  skillId: string | null;
  skill: string;
  subject: string | null;
  /** Null for someone who took a public test without an account. */
  learnerId: string | null;
  percentage: number;
}

/** Skill scores from the chosen period only. */
export function loadSkillScores(
  db: ReportDb,
  scope: ReportScope,
): Promise<SkillScoreRow[]> {
  const { orgId, instants } = scope;
  return db.$queryRaw<SkillScoreRow[]>`
    select score.skill_id as "skillId", score.skill_name as skill, score.subject,
           score.profile_id as "learnerId", score.percentage::float8 as percentage
      from public.assessment_skill_scores score
      join public.assessment_deliveries delivery on delivery.id = score.delivery_id
     where delivery.org_id = ${orgId}::uuid and delivery.deleted_at is null
       and score.percentage is not null
       and score.created_at >= ${instants.from} and score.created_at < ${instants.until}`;
}

/** Where students stand now, per skill they have been assessed on. */
export async function loadMastery(
  db: ReportDb,
  scope: ReportScope,
): Promise<Array<{ level: string; count: number }>> {
  return db.$queryRaw<Array<{ level: string; count: number }>>`
    select level, count(*)::int as count from public.assessment_skill_mastery
     where org_id = ${scope.orgId}::uuid group by level`;
}

// --- Finance --------------------------------------------------------------------------

export async function loadCurrencies(db: ReportDb, orgId: string): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ currency: string }>>`
    select currency from public.lesson_charges where org_id = ${orgId}::uuid
    union select currency from public.family_payments where org_id = ${orgId}::uuid
    union select currency from public.booking_checkout_attempts
           where org_id = ${orgId}::uuid and payment_verified_at is not null
    order by 1`;
  return rows.map(({ currency }) => currency);
}

export interface MoneyRow {
  date: string;
  amount: number;
}
export interface PaymentRow extends MoneyRow {
  method: 'booking' | 'online' | 'saved_card' | 'recorded';
}

/** Payments received, counted as the billing overview and "Payments received" count them. */
export async function loadPayments(
  db: ReportDb,
  scope: ReportScope,
  currency: string,
): Promise<PaymentRow[]> {
  const { orgId, timezone, instants } = scope;
  const rows = await db.$queryRaw<
    Array<{ date: string; method: PaymentRow['method']; amount: bigint }>
  >`
    select to_char(paid_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date, method,
           sum(amount)::bigint as amount
      from (
        select payment.paid_at, payment.amount_minor as amount,
               case when payment.origin = 'staff_record' or payment.provider = 'manual' then 'recorded'
                    when payment.origin in ('autopay', 'auto_reload') then 'saved_card'
                    else 'online' end as method
          from public.family_payments payment
         where payment.org_id = ${orgId}::uuid and payment.status = 'paid'
           and payment.currency = ${currency}
        union all
        select attempt.payment_verified_at, attempt.amount_minor, 'booking'
          from public.booking_checkout_attempts attempt
         where attempt.org_id = ${orgId}::uuid and attempt.payment_verified_at is not null
           and attempt.currency = ${currency}
      ) paid
     where paid_at >= ${instants.previousFrom} and paid_at < ${instants.until}
     group by 1, 2`;
  return rows.map((row) => ({ ...row, amount: num(row.amount) }));
}

/** Refunds on the day they were finished. */
export async function loadRefunds(
  db: ReportDb,
  scope: ReportScope,
  currency: string,
): Promise<MoneyRow[]> {
  const { orgId, timezone, instants } = scope;
  const rows = await db.$queryRaw<Array<{ date: string; amount: bigint }>>`
    select to_char(completed_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           sum(amount_minor)::bigint as amount
      from public.credit_refund_requests
     where org_id = ${orgId}::uuid and status = 'completed' and currency = ${currency}
       and completed_at >= ${instants.previousFrom} and completed_at < ${instants.until}
     group by 1`;
  return rows.map((row) => ({ ...row, amount: num(row.amount) }));
}

export interface ChargeRow {
  date: string;
  subjectId: string | null;
  subject: string | null;
  familyId: string | null;
  family: string | null;
  minutes: number;
  price: number;
  tutorPay: number;
}

/**
 * Billable lessons at their current price, before tax. A tutor's share of a forgiven
 * late cancellation is a cost with no price (ADR-019), so it comes as a row of its own.
 */
export async function loadCharges(
  db: ReportDb,
  scope: ReportScope,
  currency: string,
): Promise<ChargeRow[]> {
  const { orgId, range } = scope;
  const rows = await db.$queryRaw<
    Array<Omit<ChargeRow, 'price' | 'tutorPay'> & { price: bigint; tutorPay: bigint }>
  >`
    select to_char(cost.day, 'YYYY-MM-DD') as date, subject.id as "subjectId", subject.subject,
           family.id as "familyId", family.display_name as family,
           cost.minutes, cost.price, cost.pay as "tutorPay"
      from (
        select charge.org_id, charge.enrollment_id, charge.billing_family_id,
               charge.billing_date as day, charge.charge_minutes as minutes,
               charge.family_price_minor as price, charge.tutor_pay_minor as pay
          from (
            select distinct on (enrollment_id, occurrence_key) *
              from public.lesson_charges
             where org_id = ${orgId}::uuid
             order by enrollment_id, occurrence_key, version desc
          ) charge
         where charge.outcome = 'billable' and charge.currency = ${currency}
        union all
        select change.org_id, change.enrollment_id, enrollment.billing_family_id,
               change.tutor_share_on, 0, 0::bigint, change.tutor_share_minor
          from public.tutoring_lesson_changes change
          join public.tutoring_enrollments enrollment
            on enrollment.org_id = change.org_id and enrollment.id = change.enrollment_id
         where change.org_id = ${orgId}::uuid and change.tutor_share_minor > 0
           and change.tutor_share_currency = ${currency}
      ) cost
      join public.tutoring_enrollments enrollment
        on enrollment.org_id = cost.org_id and enrollment.id = cost.enrollment_id
      left join public.org_subject_catalog subject
        on subject.org_id = cost.org_id and subject.id = enrollment.subject_id
      left join public.families family
        on family.org_id = cost.org_id and family.id = cost.billing_family_id
     where cost.day >= ${range.previousFrom}::date and cost.day <= ${range.to}::date`;
  return rows.map((row) => ({
    ...row,
    price: num(row.price),
    tutorPay: num(row.tutorPay),
  }));
}

/** Credit families have paid for or been given and not used, today. */
export async function loadUnusedCredit(
  db: ReportDb,
  orgId: string,
  currency: string,
): Promise<number> {
  const [row] = await db.$queryRaw<Array<{ total: bigint | null }>>`
    select sum(line.amount)::bigint as total
      from public.billing_ledger_lines line
      join public.family_billing_accounts account on account.id = line.billing_account_id
     where account.org_id = ${orgId}::uuid and line.currency = ${currency}
       and line.bucket in ('paid_available', 'promo_available')`;
  return num(row?.total);
}

// --- Dedicated staff -------------------------------------------------------------------

export interface StaffLoadRow {
  profileId: string;
  name: string | null;
  familiesLed: number;
  familiesTeam: number;
  classroomsLed: number;
  classroomsTeam: number;
  /** Support requests they own that aren't resolved, confidential ones left out. */
  openRequests: number;
  /** The last day they are away, while they are. */
  awayUntil: string | null;
}

/** Everyone who runs the organization now, with what they look after today. */
export async function loadStaffLoad(
  db: ReportDb,
  scope: ReportScope,
): Promise<StaffLoadRow[]> {
  const { orgId } = scope;
  const rows = await db.$queryRaw<
    Array<
      Omit<
        StaffLoadRow,
        | 'familiesLed'
        | 'familiesTeam'
        | 'classroomsLed'
        | 'classroomsTeam'
        | 'openRequests'
      > &
        Record<
          | 'familiesLed'
          | 'familiesTeam'
          | 'classroomsLed'
          | 'classroomsTeam'
          | 'openRequests',
          bigint | number
        >
    >
  >`
    select profile.id as "profileId",
           coalesce(nullif(btrim(profile.display_name), ''),
                    nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), '')) as name,
           count(*) filter (where s.family_id is not null and s.role = 'lead') as "familiesLed",
           count(*) filter (where s.family_id is not null and s.role = 'team') as "familiesTeam",
           count(*) filter (where s.learning_space_id is not null and s.role = 'lead') as "classroomsLed",
           count(*) filter (where s.learning_space_id is not null and s.role = 'team') as "classroomsTeam",
           (select count(*) from public.support_requests r
             where r.org_id = profile.org_id and r.assignee_profile_id = profile.id
               and r.status <> 'resolved' and r.category <> 'confidential') as "openRequests",
           public.staff_away_until(profile.org_id, profile.id)::text as "awayUntil"
      from public.profiles profile
      left join public.staff_assignments s
        on s.org_id = profile.org_id and s.staff_profile_id = profile.id and s.ended_at is null
     where profile.org_id = ${orgId}::uuid
       and public.is_active_org_staff(profile.org_id, profile.id)
     group by profile.id`;
  return rows.map((row) => ({
    ...row,
    familiesLed: num(row.familiesLed),
    familiesTeam: num(row.familiesTeam),
    classroomsLed: num(row.classroomsLed),
    classroomsTeam: num(row.classroomsTeam),
    openRequests: num(row.openRequests),
  }));
}

export interface FamilyLeadRow {
  familyId: string;
  family: string | null;
  /** Its parents' names, joined. */
  parents: string | null;
  added: string;
  /** Whether its lead can act now. Someone away still counts: they come back. */
  hasLead: boolean;
  /** Questions from its members that aren't resolved, confidential ones left out. */
  openRequests: number;
}

/** Every family now, and whether someone leads it, as the Families list's views decide. */
export async function loadFamilyLeads(
  db: ReportDb,
  scope: ReportScope,
): Promise<FamilyLeadRow[]> {
  const { orgId, timezone } = scope;
  const rows = await db.$queryRaw<
    Array<Omit<FamilyLeadRow, 'openRequests'> & { openRequests: bigint | number }>
  >`
    select family.id as "familyId", nullif(btrim(family.display_name), '') as family,
           (select string_agg(distinct coalesce(nullif(btrim(parent.display_name), ''),
                   nullif(btrim(concat_ws(' ', parent.first_name, parent.last_name)), '')), ', ')
              from public.family_links link
              join public.profiles parent
                on parent.org_id = link.org_id and parent.account_id = link.guardian_account_id
               and parent.kind = 'guardian' and parent.deleted_at is null
             where link.org_id = family.org_id and link.family_id = family.id
               and link.deleted_at is null) as parents,
           to_char(family.created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as added,
           exists (select 1 from public.staff_assignments s
                    where s.org_id = family.org_id and s.family_id = family.id
                      and s.role = 'lead' and s.ended_at is null
                      and public.is_active_org_staff(s.org_id, s.staff_profile_id)) as "hasLead",
           (select count(*) from public.support_requests r
             where r.org_id = family.org_id and r.status <> 'resolved'
               and r.category <> 'confidential'
               and family.id = any(public.profile_family_ids(r.org_id, array[r.requester_profile_id])))
             as "openRequests"
      from public.families family
     where family.org_id = ${orgId}::uuid and family.deleted_at is null`;
  return rows.map((row) => ({ ...row, openRequests: num(row.openRequests) }));
}

export interface SupportResponseRow {
  /** The day the question was asked. */
  date: string;
  /** Hours to the first staff reply; null while unanswered. */
  hours: number | null;
  /** Whether the asker's family had a lead when they asked. */
  hadLead: boolean;
}

/**
 * New questions from parents and students over both periods, by whether their family had
 * a lead then. Tutors have no family, so they are left out, as are confidential questions
 * (ADR-029: assignments ignore them) and continuations of earlier ones.
 */
export function loadSupportResponses(
  db: ReportDb,
  scope: ReportScope,
): Promise<SupportResponseRow[]> {
  const { orgId, timezone, instants } = scope;
  return db.$queryRaw<SupportResponseRow[]>`
    with asked as (
      select r.created_at, r.first_response_at,
             public.profile_family_ids(r.org_id, array[r.requester_profile_id]) as family_ids
        from public.support_requests r
       where r.org_id = ${orgId}::uuid and r.category <> 'confidential'
         and r.continued_from_request_id is null
         and r.created_at >= ${instants.previousFrom} and r.created_at < ${instants.until}
    )
    select to_char(asked.created_at at time zone ${timezone}::text, 'YYYY-MM-DD') as date,
           (extract(epoch from asked.first_response_at - asked.created_at) / 3600)::float8
             as hours,
           exists (select 1 from public.staff_assignments s
                    where s.org_id = ${orgId}::uuid and s.family_id = any(asked.family_ids)
                      and s.role = 'lead' and s.created_at <= asked.created_at
                      and (s.ended_at is null or s.ended_at > asked.created_at)) as "hadLead"
      from asked
     where cardinality(asked.family_ids) > 0`;
}
