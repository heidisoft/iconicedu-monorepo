import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type {
  OrgPermissionKey,
  StaffHomeAttentionKind,
  StaffHomeAttentionVM,
  StaffHomeVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  permissionScope,
  type PermissionScope,
} from '@iconicedu/api/lib/auth/team-access';
import { BillingAdjustmentsService } from '@iconicedu/api/modules/billing/billing-adjustments.service';
import { BillingStaffAreaService } from '@iconicedu/api/modules/billing/billing-staff-area.service';
import { PENDING_TUTOR_RATE } from '@iconicedu/api/modules/billing/tutor-rate-approval';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

const STAFF_ROLES = ['owner', 'admin', 'staff'];

/** The completed sessions page shows three months, so older reports have nowhere to open. */
const DISPUTE_WINDOW_MONTHS = 3;

type AttentionCheck = {
  kind: StaffHomeAttentionKind;
  /** All needed by the page the count opens, so nobody is sent somewhere they cannot go. */
  permissions: OrgPermissionKey[];
  /** For a check that teams can open too (ADR-037), in place of the role's permissions. */
  available?: boolean;
  count: () => Promise<number>;
};

@Injectable()
export class StaffHomeService {
  private readonly logger = new Logger(StaffHomeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingStaffAreaService,
    private readonly billingSettings: BillingAdjustmentsService,
  ) {}

  async get(authUserId: string, orgId: string, now = new Date()): Promise<StaffHomeVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.roles.some((role) => STAFF_ROLES.includes(role)))
      throw new ForbiddenException('Staff access required');
    const can = (permission: OrgPermissionKey) => access.permissions.includes(permission);
    // ADR-037: classroom counts also cover what the person's teams look after.
    const [classrooms, attendance] = await Promise.all([
      permissionScope(authUserId, access, 'classrooms.view', 'classroom'),
      permissionScope(authUserId, access, 'classrooms.attendance', 'classroom'),
    ]);
    const some = (scope: PermissionScope) => scope.all || scope.ids.length > 0;

    // In the order staff should look at them.
    const checks: AttentionCheck[] = [
      {
        kind: 'disputed_sessions',
        permissions: [],
        available: some(attendance),
        count: () => this.countDisputedSessions(orgId, now, attendance),
      },
      {
        kind: 'attendance_to_decide',
        permissions: ['classrooms.approve_attendance'],
        available: some(attendance),
        count: () => this.countAttendanceToDecide(orgId, now, attendance),
      },
      {
        kind: 'unconfirmed_sessions',
        permissions: [],
        available: some(attendance),
        count: () => this.countUnconfirmedSessions(orgId, now, attendance),
      },
      {
        kind: 'billing_exceptions',
        permissions: ['billing.view'],
        count: async () =>
          (await this.billing.exceptionQueue(authUserId, orgId, now)).exceptions.length,
      },
      {
        kind: 'tutor_rates',
        permissions: ['billing.close'],
        count: () =>
          this.prisma.tutoringPricingSetting.count({
            where: { orgId, ...PENDING_TUTOR_RATE },
          }),
      },
      {
        kind: 'families_need_lead',
        // Seeing one takes users.view; doing something about it takes the other.
        permissions: ['users.view', 'staff.assign'],
        count: () => this.countFamiliesNeedingLead(orgId),
      },
      {
        kind: 'invited_people',
        permissions: ['users.view'],
        count: () => this.countInvitedPeople(orgId),
      },
      {
        kind: 'subjects_not_bookable',
        permissions: ['settings.subjects', 'billing.settings'],
        count: async () =>
          (await this.billingSettings.overview(authUserId, orgId, now)).subjects.filter(
            (subject) => subject.missing.length > 0,
          ).length,
      },
    ];

    const [activeClassrooms, people, counts] = await Promise.all([
      some(classrooms)
        ? this.orNull('classrooms', orgId, () =>
            this.countActiveClassrooms(orgId, classrooms),
          )
        : null,
      can('users.view')
        ? this.orNull('people', orgId, () => this.countPeople(orgId))
        : null,
      Promise.all(
        checks
          .filter(
            ({ permissions, available = true }) => available && permissions.every(can),
          )
          .map(async ({ kind, count }) => ({
            kind,
            count: await this.orNull(kind, orgId, count),
          })),
      ),
    ]);

    return {
      activeClassrooms,
      people,
      attention: counts.filter(
        (entry): entry is StaffHomeAttentionVM => entry.count !== null && entry.count > 0,
      ),
      attentionIncomplete: counts.some(({ count }) => count === null),
    };
  }

  /** One failing count must not take the rest of the home page with it. */
  private async orNull<T>(
    name: string,
    orgId: string,
    load: () => Promise<T>,
  ): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      this.logger.error(
        `Staff home could not load ${name} for org ${orgId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /**
   * Sessions reported as a problem that nobody has settled, as the sessions page marks
   * them: neither confirmed, nor decided by staff since the report.
   */
  private async countDisputedSessions(
    orgId: string,
    now: Date,
    scope: PermissionScope,
  ): Promise<number> {
    const all = scope.all;
    const ids = scope.all ? [] : scope.ids;
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - DISPUTE_WINDOW_MONTHS);
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from (
        select 1
          from public.class_session_completions completion
         where org_id = ${orgId}::uuid and deleted_at is null
           and session_end_at >= ${since} and session_end_at < ${now}
           and (${all} or learning_space_id = any(${ids}::uuid[]))
         group by schedule_id, occurrence_key
        having bool_or(status = 'disputed')
           and not bool_or(status in ('confirmed', 'auto_confirmed'))
           and not exists (
             select 1 from public.lesson_billing_resolutions resolution
               join public.tutoring_enrollments enrollment
                 on enrollment.org_id = resolution.org_id and enrollment.id = resolution.enrollment_id
               join public.class_schedules schedule
                 on schedule.org_id = enrollment.org_id
                and schedule.source_learning_space_id = enrollment.classroom_id
              where resolution.org_id = ${orgId}::uuid
                and schedule.id = completion.schedule_id
                and resolution.occurrence_key = completion.occurrence_key
                and resolution.undone_at is null
                and resolution.created_at > max(completion.disputed_at))
      ) disputed`;
    return row?.count ?? 0;
  }

  /** Absences and short lessons attendance staff recorded that no decision followed yet. */
  private async countAttendanceToDecide(
    orgId: string,
    now: Date,
    scope: PermissionScope,
  ): Promise<number> {
    const all = scope.all;
    const ids = scope.all ? [] : scope.ids;
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - DISPUTE_WINDOW_MONTHS);
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from (
        select distinct on (schedule_id, occurrence_key) *
          from public.session_attendance_proposals
         where org_id = ${orgId}::uuid and occurrence_key >= ${since}
         order by schedule_id, occurrence_key, created_at desc
      ) latest
      join public.class_schedules schedule
        on schedule.org_id = latest.org_id and schedule.id = latest.schedule_id
       and schedule.deleted_at is null
      where not latest.withdrawn
        and (${all} or schedule.source_learning_space_id = any(${ids}::uuid[]))
        and not exists (
          select 1 from public.lesson_billing_resolutions resolution
            join public.tutoring_enrollments enrollment
              on enrollment.org_id = resolution.org_id and enrollment.id = resolution.enrollment_id
           where resolution.org_id = latest.org_id
             and enrollment.classroom_id = schedule.source_learning_space_id
             and resolution.occurrence_key = latest.occurrence_key
             and resolution.undone_at is null
             and resolution.created_at >= latest.created_at)`;
    return row?.count ?? 0;
  }

  /**
   * Sessions of billed classes nobody answered before the prompt ran out: the family
   * isn't charged and the tutor isn't paid until somebody says it took place.
   */
  private async countUnconfirmedSessions(
    orgId: string,
    now: Date,
    scope: PermissionScope,
  ): Promise<number> {
    const all = scope.all;
    const ids = scope.all ? [] : scope.ids;
    const since = new Date(now);
    since.setUTCMonth(since.getUTCMonth() - DISPUTE_WINDOW_MONTHS);
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from (
        select 1
          from public.class_session_completions completion
          join public.class_schedules schedule
            on schedule.org_id = completion.org_id and schedule.id = completion.schedule_id
         where completion.org_id = ${orgId}::uuid and completion.deleted_at is null
           and completion.session_end_at >= ${since} and completion.session_end_at < ${now}
           and (${all} or completion.learning_space_id = any(${ids}::uuid[]))
           and exists (
             select 1 from public.tutoring_enrollments enrollment
              where enrollment.org_id = schedule.org_id
                and enrollment.classroom_id = schedule.source_learning_space_id
                and enrollment.provisioning_status = 'provisioned'
                and enrollment.billing_start_date <= completion.occurrence_key)
           and not exists (
             select 1 from public.lesson_billing_resolutions resolution
               join public.tutoring_enrollments enrollment
                 on enrollment.org_id = resolution.org_id and enrollment.id = resolution.enrollment_id
              where resolution.org_id = completion.org_id
                and enrollment.classroom_id = schedule.source_learning_space_id
                and resolution.occurrence_key = completion.occurrence_key
                and resolution.undone_at is null)
           and not exists (
             select 1 from public.session_attendance_proposals proposal
              where proposal.org_id = completion.org_id
                and proposal.schedule_id = completion.schedule_id
                and proposal.occurrence_key = completion.occurrence_key)
         group by completion.schedule_id, completion.occurrence_key
        having bool_and(completion.status = 'pending') and max(completion.expires_at) < ${now}
      ) unanswered`;
    return row?.count ?? 0;
  }

  /** As the Needs a lead list: a lead who can't act now counts as none. */
  private async countFamiliesNeedingLead(orgId: string): Promise<number> {
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      with leads as materialized (
        select s.family_id, s.staff_profile_id
          from public.staff_assignments s
         where s.org_id = ${orgId}::uuid and s.family_id is not null
           and s.role = 'lead' and s.ended_at is null
      ), able as materialized (
        select person.id
          from (select distinct staff_profile_id as id from leads) person
         where public.is_active_org_staff(${orgId}::uuid, person.id)
      )
      select count(*)::int as count
        from public.families family
       where family.org_id = ${orgId}::uuid and family.deleted_at is null
         and not exists (
           select 1 from leads join able on able.id = leads.staff_profile_id
            where leads.family_id = family.id
         )`;
    return row?.count ?? 0;
  }

  private async countInvitedPeople(orgId: string): Promise<number> {
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from public.accounts
       where org_id = ${orgId}::uuid and deleted_at is null and status = 'invited'`;
    return row?.count ?? 0;
  }

  private async countActiveClassrooms(
    orgId: string,
    scope: PermissionScope,
  ): Promise<number> {
    const all = scope.all;
    const ids = scope.all ? [] : scope.ids;
    const [row] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from public.learning_spaces
       where org_id = ${orgId}::uuid and deleted_at is null and status = 'active'
         and (${all} or id = any(${ids}::uuid[]))`;
    return row?.count ?? 0;
  }

  /** Students and tutors in the academy, including those invited but not yet active. */
  private async countPeople(
    orgId: string,
  ): Promise<{ students: number; tutors: number }> {
    const [row] = await this.prisma.$queryRaw<
      Array<{ students: number; tutors: number }>
    >`
      select count(*) filter (where profile.kind = 'child')::int as students,
             count(*) filter (where profile.kind = 'educator')::int as tutors
        from public.profiles profile
        join public.accounts account on account.id = profile.account_id
       where profile.org_id = ${orgId}::uuid and profile.deleted_at is null
         and account.deleted_at is null and account.status <> 'deleted'`;
    return { students: row?.students ?? 0, tutors: row?.tutors ?? 0 };
  }
}
