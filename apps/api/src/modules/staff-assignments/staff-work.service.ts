import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ORG_ADMIN_ROLE_KEYS,
  platformFeatureFlagKeys,
  type AssignedClassroomVM,
  type AssignedFamilyVM,
  type MyAssignedWorkVM,
  type OrgAccessVM,
  type StaffAssignedWorkVM,
  type StaffAssignmentRole,
  type StaffAssignmentSummaryResponse,
  type StaffAssignmentSummaryVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess, requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import {
  inScope,
  permissionScope,
  requireOrgPermissionScope,
  supportRequestsOpenTo,
} from '@iconicedu/api/lib/auth/team-access';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { uuidOf } from './staff-assignments.service';
import { listAwayPeriods } from './staff-cover.service';

type NameRow = {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};

type SummaryRow = NameRow & {
  target_id: string;
  role: StaffAssignmentRole;
  staff_profile_id: string;
  avatar_url: string | null;
  active: boolean;
  away_until: string | null;
  is_mine: boolean;
};

/** The lead of each target, and the reader's own part in it. */
export function summarizeAssignments(rows: SummaryRow[]): StaffAssignmentSummaryVM[] {
  const targets = new Map<string, StaffAssignmentSummaryVM>();
  for (const row of rows) {
    const target = targets.get(row.target_id) ?? {
      targetId: row.target_id,
      lead: null,
      mine: null,
    };
    if (row.role === 'lead') {
      target.lead = {
        profileId: row.staff_profile_id,
        displayName: participantDisplayName(row),
        avatarUrl: avatarOf(row.avatar_url),
        active: row.active,
        awayUntil: row.away_until,
      };
    }
    if (row.is_mine && target.mine !== 'lead') target.mine = row.role;
    targets.set(row.target_id, target);
  }
  return [...targets.values()];
}

/**
 * What staff look after, for lists and home pages (ADR-029). Reads only. An assignment
 * gives no access, so each list still needs the permission its own page needs.
 */
@Injectable()
export class StaffWorkService {
  constructor(private readonly prisma: PrismaService) {}

  /** Who leads each family or classroom, for the admin lists. */
  async summary(
    authUserId: string,
    query: { orgId?: unknown; kind?: unknown },
  ): Promise<StaffAssignmentSummaryResponse> {
    const orgId = uuidOf(query.orgId, 'orgId');
    if (query.kind !== 'family' && query.kind !== 'classroom') {
      throw new BadRequestException('kind must be family or classroom');
    }
    await assertDedicatedStaffEnabled(authUserId);
    const families = query.kind === 'family';
    // Only the families or classrooms the reader may see: all from the role, or their
    // teams' (ADR-037).
    const { access, scope } = await requireOrgPermissionScope(
      authUserId,
      orgId,
      families ? 'users.view' : 'classrooms.view',
      families ? 'family' : 'classroom',
    );
    if (!scope.all && !scope.ids.length) return { targets: [] };
    const allowed = scope.all ? null : scope.ids;
    const rows = await this.prisma.$queryRaw<SummaryRow[]>`
      with assigned as (
        select coalesce(s.family_id, s.learning_space_id) as target_id, s.role,
               s.staff_profile_id, p.account_id = ${access.accountId}::uuid as is_mine
          from public.staff_assignments s
          join public.profiles p on p.id = s.staff_profile_id
         where s.org_id = ${orgId}::uuid and s.ended_at is null
           and (s.family_id is not null) = ${families}
        union all
        -- The reader's own classrooms through their teams (ADR-036).
        select c.learning_space_id, 'team', m.staff_profile_id, true
          from public.staff_team_members m
          join public.profiles p on p.id = m.staff_profile_id
          join public.staff_teams t on t.id = m.team_id and t.archived_at is null
          join public.staff_team_classrooms c on c.team_id = t.id and c.ended_at is null
         where not ${families} and m.org_id = ${orgId}::uuid and m.ended_at is null
           and p.account_id = ${access.accountId}::uuid
      ), people as materialized (
        select p.id, p.display_name, p.first_name, p.last_name, p.avatar_url,
               public.is_active_org_staff(${orgId}::uuid, p.id) as active,
               public.staff_away_until(${orgId}::uuid, p.id)::text as away_until
          from public.profiles p
         where p.id in (select staff_profile_id from assigned)
      )
      select a.target_id, a.role, a.staff_profile_id, a.is_mine, people.display_name,
             people.first_name, people.last_name, people.avatar_url, people.active,
             people.away_until
        from assigned a
        join people on people.id = a.staff_profile_id
       where (a.role = 'lead' or a.is_mine)
         and (${allowed}::uuid[] is null or a.target_id = any(${allowed}::uuid[]))`;
    return { targets: summarizeAssignments(rows) };
  }

  /** What the signed-in owner, admin or staff member looks after. */
  async mine(authUserId: string, orgIdInput: unknown): Promise<MyAssignedWorkVM> {
    const orgId = uuidOf(orgIdInput, 'orgId');
    await assertDedicatedStaffEnabled(authUserId);
    const access = await loadOrgAccess(authUserId, orgId);
    if (
      !access.roles.some((role) =>
        (ORG_ADMIN_ROLE_KEYS as readonly string[]).includes(role),
      )
    ) {
      throw new ForbiddenException('Staff access required');
    }
    const [work, openRequests] = await Promise.all([
      this.assignedWork(authUserId, orgId, access.accountId, access),
      this.openRequests(authUserId, orgId, access),
    ]);
    return { ...work, openRequests };
  }

  /** What one staff member looks after, for their page in Users. */
  async person(
    authUserId: string,
    query: { orgId?: unknown; accountId?: unknown },
  ): Promise<StaffAssignedWorkVM> {
    const orgId = uuidOf(query.orgId, 'orgId');
    const accountId = uuidOf(query.accountId, 'accountId');
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, orgId, 'users.view');
    const [known] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.accounts
       where id = ${accountId}::uuid and org_id = ${orgId}::uuid`;
    if (!known) throw new NotFoundException('Person not found');
    return this.assignedWork(authUserId, orgId, accountId, access);
  }

  /**
   * `reader` decides what is shown, whoever the work belongs to: every family and classroom
   * when their role grants the view, only their teams' when a team does (ADR-037), and no
   * list at all when neither does.
   */
  private async assignedWork(
    authUserId: string,
    orgId: string,
    accountId: string,
    reader: OrgAccessVM,
  ): Promise<StaffAssignedWorkVM> {
    const [familyScope, classroomScope] = await Promise.all([
      permissionScope(authUserId, reader, 'users.view', 'family'),
      permissionScope(authUserId, reader, 'classrooms.view', 'classroom'),
    ]);
    const holds = (permission: 'users.view' | 'classrooms.view') =>
      reader.permissions.includes(permission) ||
      !!reader.teamPermissions?.includes(permission);
    const [families, classrooms, away] = await Promise.all([
      holds('users.view')
        ? this.families(orgId, accountId).then((rows) =>
            rows.filter((row) => inScope(familyScope, row.familyId)),
          )
        : null,
      holds('classrooms.view')
        ? this.classrooms(orgId, accountId, reader).then((rows) =>
            rows.filter((row) => inScope(classroomScope, row.learningSpaceId)),
          )
        : null,
      listAwayPeriods(this.prisma, orgId, accountId),
    ]);
    return {
      families,
      classrooms,
      away,
      canAssign: reader.permissions.includes('staff.assign'),
    };
  }

  private async families(orgId: string, accountId: string): Promise<AssignedFamilyVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{ family_id: string; name: string; role: StaffAssignmentRole }>
    >`
      select f.id as family_id, f.display_name as name, s.role
        from public.staff_assignments s
        join public.profiles p on p.id = s.staff_profile_id
        join public.families f on f.id = s.family_id
       where s.org_id = ${orgId}::uuid and s.ended_at is null
         and p.account_id = ${accountId}::uuid and f.deleted_at is null
       order by s.role <> 'lead', lower(f.display_name), f.id`;
    if (!rows.length) return [];
    const guardians = await this.prisma.$queryRaw<
      Array<NameRow & { family_id: string; account_id: string }>
    >`
      select distinct on (l.family_id, a.id) l.family_id, a.id as account_id,
             p.display_name, p.first_name, p.last_name
        from public.family_links l
        join public.accounts a on a.id = l.guardian_account_id and a.deleted_at is null
        join public.profiles p
          on p.account_id = a.id and p.org_id = l.org_id and p.kind = 'guardian'
             and p.deleted_at is null
       where l.org_id = ${orgId}::uuid and l.deleted_at is null
         and l.family_id = any(${rows.map((row) => row.family_id)}::uuid[])
       order by l.family_id, a.id, p.created_at`;
    return rows.map((row) => ({
      familyId: row.family_id,
      displayName: row.name,
      role: row.role,
      guardians: guardians
        .filter((guardian) => guardian.family_id === row.family_id)
        .map((guardian) => ({
          accountId: guardian.account_id,
          displayName: participantDisplayName(guardian),
        })),
    }));
  }

  /** An archived classroom keeps its assignments and leaves everyone's lists. */
  private async classrooms(
    orgId: string,
    accountId: string,
    reader: OrgAccessVM,
  ): Promise<AssignedClassroomVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        title: string;
        subject: string | null;
        role: StaffAssignmentRole;
        channel_id: string | null;
        teams: string[];
      }>
    >`
      with mine as (
        -- Their own assignments, and the classrooms of the teams they are on (ADR-036).
        select s.learning_space_id, s.role, null::text as team
          from public.staff_assignments s
          join public.profiles p on p.id = s.staff_profile_id
         where s.org_id = ${orgId}::uuid and s.ended_at is null
           and s.learning_space_id is not null and p.account_id = ${accountId}::uuid
        union all
        select c.learning_space_id, 'team', t.name
          from public.staff_team_members m
          join public.profiles p on p.id = m.staff_profile_id
          join public.staff_teams t on t.id = m.team_id and t.archived_at is null
          join public.staff_team_classrooms c on c.team_id = t.id and c.ended_at is null
         where m.org_id = ${orgId}::uuid and m.ended_at is null
           and p.account_id = ${accountId}::uuid
      ), per_classroom as (
        select learning_space_id,
               -- A direct part wins: lead, then team; a team only adds its name.
               (array_agg(role order by role <> 'lead', team is not null))[1] as role,
               coalesce(array_agg(distinct team) filter (where team is not null), '{}')
                 as teams,
               bool_or(team is null) as direct
          from mine
         group by learning_space_id
      )
      select l.id, l.title, l.subject, s.role,
             case when s.direct then '{}'::text[] else s.teams end as teams,
             channel.id as channel_id
        from per_classroom s
        join public.learning_spaces l on l.id = s.learning_space_id
        left join lateral (
          select c.id
            from public.learning_space_channels lc
            join public.channels c on c.id = lc.channel_id and c.deleted_at is null
           where lc.learning_space_id = l.id and lc.deleted_at is null and lc.is_primary
             and (${reader.permissions.includes('messages.view')} or exists (
               select 1 from public.channel_members m
                 join public.profiles mp on mp.id = m.profile_id
                where m.channel_id = c.id and m.deleted_at is null
                  and mp.account_id = ${reader.accountId}::uuid and mp.deleted_at is null
             ))
           limit 1
        ) channel on true
       where l.deleted_at is null and l.status <> 'archived'
       order by s.role <> 'lead', lower(l.title), l.id`;
    return rows.map((row) => ({
      learningSpaceId: row.id,
      title: row.title,
      subject: row.subject,
      role: row.role,
      channelId: row.channel_id,
      teams: [...row.teams].sort((a, b) => a.localeCompare(b)),
    }));
  }

  /** The same requests as Mine in the support queue. */
  private async openRequests(
    authUserId: string,
    orgId: string,
    access: OrgAccessVM,
  ): Promise<number | null> {
    const fromRole = access.permissions.includes('support.answer');
    if (!fromRole && !access.teamPermissions?.includes('support.answer')) return null;
    const enabled = await evaluateApiBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableSupportQueue,
      distinctId: authUserId,
    });
    if (!enabled) return null;
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select r.id
        from public.support_requests r
        join public.profiles p on p.id = r.assignee_profile_id
       where r.org_id = ${orgId}::uuid and r.status <> 'resolved'
         and p.account_id = ${access.accountId}::uuid
         and (r.category <> 'confidential'
              or ${access.permissions.includes('support.confidential')})`;
    if (fromRole) return rows.length;
    // Through a team, only the requests the queue would show them (ADR-037 step 3).
    const open = await supportRequestsOpenTo(
      authUserId,
      orgId,
      rows.map((row) => row.id),
    );
    return rows.filter((row) => open.has(row.id)).length;
  }
}
