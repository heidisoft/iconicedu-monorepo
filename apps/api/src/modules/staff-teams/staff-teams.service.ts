import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ORG_PERMISSION_DETAILS,
  STAFF_TEAM_GRANTABLE_PERMISSION_KEYS,
  isOwnerGrantedPermissionKey,
  isStaffTeamKind,
  isStaffTeamPermissionKey,
  normalizeStaffTeamPermissions,
  type StaffTeamKind,
  type StaffTeamPermissionKey,
  STAFF_TEAM_CLASSROOMS_MAX,
  STAFF_TEAM_DESCRIPTION_MAX,
  STAFF_TEAM_FAMILIES_MAX,
  STAFF_TEAM_MEMBERS_MAX,
  STAFF_TEAM_NAME_MAX,
  STAFF_TEAM_TUTORS_MAX,
  SUPPORT_KEPT_TO_TEAM_BY_DEFAULT,
  SUPPORT_ROUTABLE_CATEGORIES,
  type ClassroomStaffTeamVM,
  type TutorTeamsResponse,
  type OrgAccessVM,
  type OrgPermissionKey,
  type SupportCategoryRouteVM,
  type SupportRoutableCategory,
  type NewFamilyTeamSavePayload,
  type SupportRoutingSavePayload,
  type StaffTeamClassroomVM,
  type StaffTeamFamilyOptionVM,
  type StaffTeamFamilyVM,
  type StaffTeamSavePayload,
  type StaffTeamTutorOptionVM,
  type StaffTeamTutorVM,
  type StaffTeamVM,
  type StaffTeamsResponse,
} from '@iconicedu/shared-types';
import { loadOrgAccess, requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { listOrgAdminMembers } from '@iconicedu/api/lib/org/permission-holders';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import {
  publishTeamAccessNotices,
  teamAccessChanges,
  type TeamAccessChange,
} from '@iconicedu/api/lib/staff-assignments/team-access-notices';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import {
  staffTeamSummaries,
  uuidOf,
} from '@iconicedu/api/modules/staff-assignments/staff-assignments.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';
import { getRequestContext } from '@iconicedu/api/observability/request-context';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

type TeamRow = {
  id: string;
  name: string;
  description: string | null;
  kind: StaffTeamKind;
  permissions: StaffTeamPermissionKey[];
  updated_at: Date;
};
type MemberRow = {
  team_id: string;
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  active: boolean;
};
type ClassroomRow = {
  team_id: string;
  id: string;
  title: string;
  subject: string | null;
};
type FamilyRow = { team_id: string; id: string; display_name: string };
type TutorRow = {
  team_id: string;
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
};

type TeamSets = {
  memberProfileIds: string[];
  learningSpaceIds: string[];
  familyIds: string[];
  tutorProfileIds: string[];
};
const NO_SETS: TeamSets = {
  memberProfileIds: [],
  learningSpaceIds: [],
  familyIds: [],
  tutorProfileIds: [],
};

const familyOf = (row: Omit<FamilyRow, 'team_id'>): StaffTeamFamilyVM => ({
  familyId: row.id,
  name: row.display_name,
});
const tutorOf = (row: Omit<TutorRow, 'team_id'>): StaffTeamTutorVM => ({
  profileId: row.id,
  displayName: participantDisplayName(row),
  avatarUrl: avatarOf(row.avatar_url),
});

function idList(value: unknown, name: string, max: number): string[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new BadRequestException(`${name} must be a list of up to ${max} ids`);
  }
  return [...new Set(value.map((id) => uuidOf(id, name)))];
}

/** `POST /staff-teams` and `PUT /staff-teams/:teamId` bodies, after validation. */
export function parseStaffTeamSave(
  body: unknown,
  options: { update: boolean },
): StaffTeamSavePayload {
  const input = (body ?? {}) as Record<string, unknown>;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > STAFF_TEAM_NAME_MAX) {
    throw new BadRequestException(
      `Give the team a name of up to ${STAFF_TEAM_NAME_MAX} characters`,
    );
  }
  const description =
    input.description === null || input.description === undefined
      ? null
      : typeof input.description === 'string'
        ? input.description.trim() || null
        : null;
  if (description && description.length > STAFF_TEAM_DESCRIPTION_MAX) {
    throw new BadRequestException(
      `A description is up to ${STAFF_TEAM_DESCRIPTION_MAX} characters`,
    );
  }
  if (options.update && typeof input.version !== 'string') {
    throw new BadRequestException('version is required');
  }
  return {
    orgId: uuidOf(input.orgId, 'orgId'),
    name,
    description,
    memberProfileIds: idList(
      input.memberProfileIds,
      'memberProfileIds',
      STAFF_TEAM_MEMBERS_MAX,
    ),
    learningSpaceIds: idList(
      input.learningSpaceIds,
      'learningSpaceIds',
      STAFF_TEAM_CLASSROOMS_MAX,
    ),
    familyIds: idList(input.familyIds ?? [], 'familyIds', STAFF_TEAM_FAMILIES_MAX),
    tutorProfileIds: idList(
      input.tutorProfileIds ?? [],
      'tutorProfileIds',
      STAFF_TEAM_TUTORS_MAX,
    ),
    ...(input.kind === undefined ? {} : { kind: kindOf(input.kind) }),
    ...(input.permissions === undefined
      ? {}
      : { permissions: teamPermissionsOf(input.permissions) }),
    ...(options.update ? { version: input.version as string } : {}),
  };
}

function kindOf(value: unknown): StaffTeamKind {
  if (!isStaffTeamKind(value)) throw new BadRequestException('Unknown kind of team');
  return value;
}

function teamPermissionsOf(value: unknown): StaffTeamPermissionKey[] {
  if (
    !Array.isArray(value) ||
    value.length > STAFF_TEAM_GRANTABLE_PERMISSION_KEYS.length
  ) {
    throw new BadRequestException('permissions must be a list of team permissions');
  }
  const bad = value.find((key) => !isStaffTeamPermissionKey(key));
  if (bad !== undefined) {
    throw new BadRequestException(
      `${String(bad)} can’t be given by a team: it applies to the whole organization`,
    );
  }
  // Each action brings its area's view, in the catalogue's order, so stored lists compare
  // and read the same.
  return normalizeStaffTeamPermissions(value as StaffTeamPermissionKey[]);
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * The team permissions someone may give or take away (ADR-037 §5): those their role holds,
 * and billing ones only for owners.
 */
export function grantableTeamPermissions(access: OrgAccessVM): StaffTeamPermissionKey[] {
  const owner = access.roles.includes('owner');
  return STAFF_TEAM_GRANTABLE_PERMISSION_KEYS.filter(
    (key) =>
      access.permissions.includes(key) && (owner || !isOwnerGrantedPermissionKey(key)),
  );
}

/**
 * Nobody can hand out what they don't hold (ADR-037 §5). `doing` finishes "You can't …",
 * such as "add people to this team".
 */
export function assertMayGive(
  access: OrgAccessVM,
  keys: readonly StaffTeamPermissionKey[],
  doing: string,
): void {
  const may = grantableTeamPermissions(access);
  const missing = keys.filter((key) => !may.includes(key));
  if (!missing.length) return;
  if (!access.roles.includes('owner') && missing.some(isOwnerGrantedPermissionKey)) {
    throw new ForbiddenException(
      `Only owners can ${doing} when billing permissions are involved.`,
    );
  }
  const labels = missing.map((key) => ORG_PERMISSION_DETAILS[key].label).join(', ');
  throw new ForbiddenException(
    `You can’t ${doing}: it involves ${labels}, which you don’t hold.`,
  );
}

function requireHeld(access: OrgAccessVM, permission: OrgPermissionKey) {
  if (!access.permissions.includes(permission)) {
    throw new ForbiddenException(
      `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
    );
  }
}

const versionOf = (updatedAt: Date) => updatedAt.toISOString();

const isRoutable = (value: unknown): value is SupportRoutableCategory =>
  (SUPPORT_ROUTABLE_CATEGORIES as readonly unknown[]).includes(value);

/** `PUT /staff-teams/routing` body, after validation. */
export function parseSupportRouting(body: unknown): SupportRoutingSavePayload {
  const input = (body ?? {}) as Record<string, unknown>;
  if (
    !Array.isArray(input.routes) ||
    input.routes.length > SUPPORT_ROUTABLE_CATEGORIES.length
  ) {
    throw new BadRequestException('routes must be a list of categories and teams');
  }
  const seen = new Set<string>();
  const routes = input.routes.map((value): SupportCategoryRouteVM => {
    const route = (value ?? {}) as Record<string, unknown>;
    if (!isRoutable(route.category)) {
      throw new BadRequestException(
        route.category === 'confidential'
          ? 'Confidential requests keep their own handlers'
          : 'Unknown category',
      );
    }
    if (seen.has(route.category)) {
      throw new BadRequestException('Each category goes to one team');
    }
    seen.add(route.category);
    const teamId =
      route.teamId === null || route.teamId === undefined
        ? null
        : uuidOf(route.teamId, 'teamId');
    return {
      category: route.category,
      teamId,
      // Billing and Tutor pay start kept to their team (ADR-037 §6).
      keptToTeam:
        teamId !== null &&
        (typeof route.keptToTeam === 'boolean'
          ? route.keptToTeam
          : SUPPORT_KEPT_TO_TEAM_BY_DEFAULT.includes(route.category)),
    };
  });
  return { orgId: uuidOf(input.orgId, 'orgId'), routes };
}

/** `PUT /staff-teams/new-families` body, after validation. */
export function parseNewFamilyTeam(body: unknown): NewFamilyTeamSavePayload {
  const input = (body ?? {}) as Record<string, unknown>;
  return {
    orgId: uuidOf(input.orgId, 'orgId'),
    // Asked for by name: leaving it out must not turn the choice off.
    teamId: input.teamId === null ? null : uuidOf(input.teamId, 'teamId'),
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return true;
    if (error.code === 'P2010')
      return String((error.meta as { code?: unknown } | undefined)?.code) === '23505';
  }
  return /23505|unique constraint/i.test(error instanceof Error ? error.message : '');
}

/**
 * Staff teams (ADR-036). A team's members count as the team of every classroom and family
 * it has, through `dedicated_staff()`; nothing is copied onto them. Teams can also be given
 * tutors (§10) and support categories (§9).
 */
@Injectable()
export class StaffTeamsService {
  private readonly logger = new Logger(StaffTeamsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async authorize(
    authUserId: string,
    orgId: string,
    permission: OrgPermissionKey,
  ): Promise<OrgAccessVM> {
    await assertDedicatedStaffEnabled(authUserId);
    return requireOrgPermission(authUserId, orgId, permission);
  }

  async list(authUserId: string, orgIdInput: unknown): Promise<StaffTeamsResponse> {
    const orgId = uuidOf(orgIdInput, 'orgId');
    const access = await this.authorize(authUserId, orgId, 'users.view');
    const seesClassrooms = access.permissions.includes('classrooms.view');
    const canManage = access.permissions.includes('teams.manage');
    const canAssign = access.permissions.includes('staff.assign');
    const [
      teams,
      classroomOptions,
      familyOptions,
      tutorOptions,
      routing,
      newFamilyTeamId,
      newTutorTeamId,
    ] = await Promise.all([
      this.readTeams(this.prisma, orgId, { seesClassrooms }),
      canAssign && seesClassrooms ? this.classroomOptions(orgId) : null,
      canAssign ? this.familyOptions(orgId) : null,
      canAssign ? this.tutorOptions(orgId) : null,
      this.readRouting(orgId),
      this.readNewcomerTeam(orgId, 'families'),
      this.readNewcomerTeam(orgId, 'tutors'),
    ]);
    return {
      teams,
      canManage,
      canAssign,
      grantablePermissions: canManage ? grantableTeamPermissions(access) : [],
      classroomOptions,
      familyOptions,
      tutorOptions,
      routing,
      newFamilyTeamId,
      newTutorTeamId,
    };
  }

  /**
   * Chooses the team every family made from now on joins as its home team (§11), or none.
   * Families made before keep the teams they have.
   */
  saveNewFamilyTeam(
    authUserId: string,
    body: unknown,
  ): Promise<{ teamId: string | null }> {
    return this.saveNewcomerTeam(authUserId, body, 'families');
  }

  /** The same for tutors who sign up from now on (§13). */
  saveNewTutorTeam(
    authUserId: string,
    body: unknown,
  ): Promise<{ teamId: string | null }> {
    return this.saveNewcomerTeam(authUserId, body, 'tutors');
  }

  private async saveNewcomerTeam(
    authUserId: string,
    body: unknown,
    who: 'families' | 'tutors',
  ): Promise<{ teamId: string | null }> {
    const input = parseNewFamilyTeam(body);
    const access = await this.authorize(authUserId, input.orgId, 'staff.assign');
    await this.prisma.$transaction(async (tx) => {
      // Two saves take turns, also when nothing was chosen yet.
      await tx.$queryRaw`
        select 1 from public.orgs where id = ${input.orgId}::uuid for no key update`;
      // The two tables have the same shape.
      const table = (
        who === 'families' ? tx.defaultFamilyTeam : tx.defaultTutorTeam
      ) as typeof tx.defaultFamilyTeam;
      const before = await table.findUnique({
        where: { orgId: input.orgId },
        select: { teamId: true },
      });
      if ((before?.teamId ?? null) === input.teamId) return;
      let name: string | null = null;
      if (input.teamId) {
        const [team] = await tx.$queryRaw<
          Array<{ name: string; permissions: StaffTeamPermissionKey[] }>
        >`
          select name, permissions from public.staff_teams
           where id = ${input.teamId}::uuid and org_id = ${input.orgId}::uuid
             and archived_at is null
             for no key update`;
        if (!team) throw new NotFoundException('Team not found');
        // Every new family or tutor would be given to it (ADR-037 §5).
        assertMayGive(
          access,
          team.permissions,
          `make ${team.name} the team for new ${who}`,
        );
        name = team.name;
        await table.upsert({
          where: { orgId: input.orgId },
          create: {
            orgId: input.orgId,
            teamId: input.teamId,
            chosenBy: access.accountId,
          },
          update: {
            teamId: input.teamId,
            chosenAt: new Date(),
            chosenBy: access.accountId,
          },
        });
      } else {
        await table.deleteMany({ where: { orgId: input.orgId } });
      }
      await this.audit(
        tx,
        access,
        who === 'families' ? 'staff_team.new_families' : 'staff_team.new_tutors',
        input.orgId,
        name ? { teamId: input.teamId as string, name } : {},
        'organization',
      );
    });
    return { teamId: await this.readNewcomerTeam(input.orgId, who) };
  }

  /** The team new families or tutors join, when it is still active. */
  private async readNewcomerTeam(
    orgId: string,
    who: 'families' | 'tutors',
  ): Promise<string | null> {
    const [row] =
      who === 'families'
        ? await this.prisma.$queryRaw<Array<{ team_id: string }>>`
            select d.team_id from public.default_family_teams d
              join public.staff_teams t on t.id = d.team_id and t.archived_at is null
             where d.org_id = ${orgId}::uuid`
        : await this.prisma.$queryRaw<Array<{ team_id: string }>>`
            select d.team_id from public.default_tutor_teams d
              join public.staff_teams t on t.id = d.team_id and t.archived_at is null
             where d.org_id = ${orgId}::uuid`;
    return row?.team_id ?? null;
  }

  /**
   * The teams that look after one classroom, chosen on the classroom's own screen (§2). Each
   * team changed gets a new version, so a team saved from an older view is refused, and an
   * audit entry. Needs `staff.assign` and `classrooms.view`, as giving a team classrooms does.
   */
  async saveClassroomTeams(
    authUserId: string,
    learningSpaceIdInput: unknown,
    body: unknown,
  ): Promise<ClassroomStaffTeamVM[]> {
    return this.saveTargetTeams(
      authUserId,
      'classroom',
      uuidOf(learningSpaceIdInput, 'learningSpaceId'),
      body,
    );
  }

  /** A family's home teams, from its Staff dialog (ADR-036 §13). */
  async saveFamilyTeams(
    authUserId: string,
    familyIdInput: unknown,
    body: unknown,
  ): Promise<ClassroomStaffTeamVM[]> {
    return this.saveTargetTeams(
      authUserId,
      'family',
      uuidOf(familyIdInput, 'familyId'),
      body,
    );
  }

  /** A tutor's home teams, from the Tutors list (ADR-036 §13). */
  async saveTutorTeams(
    authUserId: string,
    tutorProfileIdInput: unknown,
    body: unknown,
  ): Promise<ClassroomStaffTeamVM[]> {
    return this.saveTargetTeams(
      authUserId,
      'tutor',
      uuidOf(tutorProfileIdInput, 'tutorProfileId'),
      body,
    );
  }

  /** A tutor's home teams and the teams they could have (§13). */
  async tutorTeams(
    authUserId: string,
    tutorProfileIdInput: unknown,
    orgIdInput: unknown,
  ): Promise<TutorTeamsResponse> {
    const tutorProfileId = uuidOf(tutorProfileIdInput, 'tutorProfileId');
    const orgId = uuidOf(orgIdInput, 'orgId');
    const access = await this.authorize(authUserId, orgId, 'users.view');
    await this.assertTutors(orgId, [tutorProfileId], []);
    const canAssign = access.permissions.includes('staff.assign');
    const supabase = createSupabaseServiceClient();
    return {
      teams: await staffTeamSummaries(
        supabase,
        orgId,
        await this.linkedTeamIds(this.prisma, orgId, 'tutor', tutorProfileId),
      ),
      teamOptions: canAssign ? await staffTeamSummaries(supabase, orgId, null) : null,
      canAssign,
    };
  }

  /**
   * Replaces the teams of one classroom, family or tutor. `expectedTeamIds` are the teams
   * the editor showed: if they changed since, the save is refused (409). Every team that
   * gains or loses it gets a new version and a `staff_team.updated` entry. With
   * `withClassrooms`, a family's or tutor's new teams also get the classrooms they are in
   * now (§8), when the reader may change classrooms.
   */
  private async saveTargetTeams(
    authUserId: string,
    kind: 'classroom' | 'family' | 'tutor',
    targetId: string,
    body: unknown,
  ): Promise<ClassroomStaffTeamVM[]> {
    const input = (body ?? {}) as Record<string, unknown>;
    const orgId = uuidOf(input.orgId, 'orgId');
    const teamIds = idList(input.teamIds, 'teamIds', 100);
    const expected = idList(input.expectedTeamIds, 'expectedTeamIds', 100);
    const access = await this.authorize(authUserId, orgId, 'staff.assign');
    if (kind === 'classroom') {
      this.assertMayChangeClassrooms(access, [targetId], []);
      await this.assertClassrooms(orgId, [targetId], []);
    } else if (kind === 'family') {
      await this.assertFamilies(orgId, [targetId], []);
    } else {
      await this.assertTutors(orgId, [targetId], []);
    }
    const bringClassrooms =
      kind !== 'classroom' &&
      input.withClassrooms === true &&
      access.permissions.includes('classrooms.view');
    if (teamIds.length) {
      const [{ count }] = await this.prisma.$queryRaw<Array<{ count: number }>>`
        select count(*)::int as count from public.staff_teams
         where org_id = ${orgId}::uuid and id = any(${teamIds}::uuid[])
           and archived_at is null`;
      if (count !== teamIds.length) throw new NotFoundException('Team not found');
    }
    const what =
      kind === 'classroom' ? 'classroom' : kind === 'family' ? 'family' : 'tutor';
    // Members of a granting team that gained or lost this target (ADR-037 §7).
    let looksAfter: Array<{ name: string; changes: TeamAccessChange[] }> = [];
    await this.prisma.$transaction(async (tx) => {
      // The same lock the team's own save takes, so the two take turns.
      await tx.$queryRaw`
        select id from public.staff_teams
         where org_id = ${orgId}::uuid
           and id = any(${[...new Set([...teamIds, ...expected])]}::uuid[])
         order by id
           for update`;
      const current = await this.linkedTeamIds(tx, orgId, kind, targetId);
      const same = (a: string[], b: string[]) =>
        a.length === b.length && a.every((id) => b.includes(id));
      if (!same(current, expected)) {
        throw new ConflictException(
          `Someone else changed this ${what}’s teams. Reload it and try again.`,
        );
      }
      const added = teamIds.filter((id) => !current.includes(id));
      const removed = current.filter((id) => !teamIds.includes(id));
      if (added.length) {
        // A team that gives permissions gains this target (ADR-037 §5).
        const granting = await tx.$queryRaw<
          Array<{ name: string; permissions: StaffTeamPermissionKey[] }>
        >`
          select name, permissions from public.staff_teams
           where org_id = ${orgId}::uuid and id = any(${added}::uuid[])
             and cardinality(permissions) > 0
           order by lower(name)`;
        for (const team of granting) {
          assertMayGive(access, team.permissions, `give ${team.name} this ${what}`);
        }
      }
      const now = new Date();
      const ended = { endedAt: now, endedBy: access.accountId };
      if (removed.length) {
        const open = { orgId, endedAt: null, teamId: { in: removed } };
        if (kind === 'classroom') {
          await tx.staffTeamClassroom.updateMany({
            where: { ...open, learningSpaceId: targetId },
            data: ended,
          });
        } else if (kind === 'family') {
          await tx.staffTeamFamily.updateMany({
            where: { ...open, familyId: targetId },
            data: ended,
          });
        } else {
          await tx.staffTeamTutor.updateMany({
            where: { ...open, tutorProfileId: targetId },
            data: ended,
          });
        }
      }
      if (added.length) {
        const base = (teamId: string) => ({ orgId, teamId, createdBy: access.accountId });
        if (kind === 'classroom') {
          await tx.staffTeamClassroom.createMany({
            data: added.map((teamId) => ({ ...base(teamId), learningSpaceId: targetId })),
          });
        } else if (kind === 'family') {
          await tx.staffTeamFamily.createMany({
            data: added.map((teamId) => ({ ...base(teamId), familyId: targetId })),
          });
        } else {
          await tx.staffTeamTutor.createMany({
            data: added.map((teamId) => ({ ...base(teamId), tutorProfileId: targetId })),
          });
        }
      }
      const rooms =
        bringClassrooms && added.length
          ? await this.classroomsOf(tx, orgId, kind as 'family' | 'tutor', targetId)
          : [];
      if (rooms.length) {
        await tx.staffTeamClassroom.createMany({
          data: added.flatMap((teamId) =>
            rooms.map((learningSpaceId) => ({
              orgId,
              teamId,
              learningSpaceId,
              createdBy: access.accountId,
            })),
          ),
          // Already the team's: left as they are.
          skipDuplicates: true,
        });
      }
      const changed = [...added, ...removed];
      if (changed.length) {
        const granting = await tx.$queryRaw<
          Array<{ name: string; permissions: string[]; members: string[] }>
        >`
          select t.name, t.permissions,
                 coalesce(array_agg(m.staff_profile_id::text)
                   filter (where m.staff_profile_id is not null), '{}') as members
            from public.staff_teams t
            left join public.staff_team_members m
              on m.team_id = t.id and m.ended_at is null
           where t.org_id = ${orgId}::uuid and t.id = any(${changed}::uuid[])
             and cardinality(t.permissions) > 0
           group by t.id, t.name, t.permissions`;
        looksAfter = granting.map((team) => {
          const state = { memberProfileIds: team.members, permissions: team.permissions };
          return { name: team.name, changes: teamAccessChanges(state, state, true) };
        });
      }
      const counted =
        kind === 'classroom' ? 'classrooms' : kind === 'family' ? 'families' : 'tutors';
      for (const teamId of [...added, ...removed]) {
        const [team] = await tx.$queryRaw<Array<{ name: string }>>`
          update public.staff_teams set updated_at = now()
           where id = ${teamId}::uuid returning name`;
        await this.audit(tx, access, 'staff_team.updated', teamId, {
          name: team?.name ?? '',
          [`${counted}Added`]: added.includes(teamId) ? 1 : 0,
          [`${counted}Removed`]: removed.includes(teamId) ? 1 : 0,
          ...(rooms.length && added.includes(teamId)
            ? { classroomsBrought: rooms.length }
            : {}),
        });
      }
    });
    for (const team of looksAfter) {
      await this.tellAccessChanged(orgId, team.name, access, team.changes);
    }
    return staffTeamSummaries(
      createSupabaseServiceClient(),
      orgId,
      await this.linkedTeamIds(this.prisma, orgId, kind, targetId),
    );
  }

  /** The active teams one classroom, family or tutor is on. */
  private async linkedTeamIds(
    db: Db,
    orgId: string,
    kind: 'classroom' | 'family' | 'tutor',
    targetId: string,
  ): Promise<string[]> {
    const rows =
      kind === 'classroom'
        ? await db.$queryRaw<Array<{ team_id: string }>>`
            select c.team_id from public.staff_team_classrooms c
              join public.staff_teams t on t.id = c.team_id and t.archived_at is null
             where c.org_id = ${orgId}::uuid and c.learning_space_id = ${targetId}::uuid
               and c.ended_at is null`
        : kind === 'family'
          ? await db.$queryRaw<Array<{ team_id: string }>>`
              select h.team_id from public.staff_team_families h
                join public.staff_teams t on t.id = h.team_id and t.archived_at is null
               where h.org_id = ${orgId}::uuid and h.family_id = ${targetId}::uuid
                 and h.ended_at is null`
          : await db.$queryRaw<Array<{ team_id: string }>>`
              select h.team_id from public.staff_team_tutors h
                join public.staff_teams t on t.id = h.team_id and t.archived_at is null
               where h.org_id = ${orgId}::uuid and h.tutor_profile_id = ${targetId}::uuid
                 and h.ended_at is null`;
    return rows.map((row) => row.team_id);
  }

  /** The classrooms a family or tutor is in now (§8), as `familyOptions` counts them. */
  private async classroomsOf(
    db: Db,
    orgId: string,
    kind: 'family' | 'tutor',
    targetId: string,
  ): Promise<string[]> {
    const rows =
      kind === 'family'
        ? await db.$queryRaw<Array<{ id: string }>>`
            select distinct ls.id
              from public.family_links l
              join public.profiles p
                on p.org_id = l.org_id and p.deleted_at is null
               and ((p.kind = 'guardian' and p.account_id = l.guardian_account_id)
                    or (p.kind = 'child' and p.account_id = l.child_account_id))
              join public.learning_space_participants sp
                on sp.profile_id = p.id and sp.org_id = l.org_id and sp.deleted_at is null
              join public.learning_spaces ls
                on ls.id = sp.learning_space_id and ls.deleted_at is null
               and ls.status <> 'archived'
             where l.org_id = ${orgId}::uuid and l.family_id = ${targetId}::uuid
               and l.deleted_at is null`
        : await db.$queryRaw<Array<{ id: string }>>`
            select distinct ls.id
              from public.learning_space_participants sp
              join public.learning_spaces ls
                on ls.id = sp.learning_space_id and ls.deleted_at is null
               and ls.status <> 'archived'
             where sp.org_id = ${orgId}::uuid and sp.profile_id = ${targetId}::uuid
               and sp.deleted_at is null`;
    return rows.map((row) => row.id);
  }

  /** Sends support categories to teams (§9). Needs `staff.assign`, like the teams. */
  async saveRouting(
    authUserId: string,
    body: unknown,
  ): Promise<SupportCategoryRouteVM[]> {
    const input = parseSupportRouting(body);
    const access = await this.authorize(authUserId, input.orgId, 'staff.assign');
    const routes = input.routes.filter(
      (route): route is SupportCategoryRouteVM & { teamId: string } => !!route.teamId,
    );
    const teamIds = [...new Set(routes.map((route) => route.teamId))];
    if (teamIds.length) {
      const [{ count }] = await this.prisma.$queryRaw<Array<{ count: number }>>`
        select count(*)::int as count from public.staff_teams
         where org_id = ${input.orgId}::uuid and id = any(${teamIds}::uuid[])
           and archived_at is null`;
      if (count !== teamIds.length) throw new NotFoundException('Team not found');
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.supportCategoryTeam.findMany({
        where: { orgId: input.orgId },
        select: { category: true, teamId: true, keptToTeam: true },
      });
      await tx.supportCategoryTeam.deleteMany({
        where: {
          orgId: input.orgId,
          category: { notIn: routes.map((route) => route.category) },
        },
      });
      for (const route of routes) {
        await tx.supportCategoryTeam.upsert({
          where: { orgId_category: { orgId: input.orgId, category: route.category } },
          create: {
            orgId: input.orgId,
            category: route.category,
            teamId: route.teamId,
            keptToTeam: route.keptToTeam,
            updatedBy: access.accountId,
          },
          update: {
            teamId: route.teamId,
            keptToTeam: route.keptToTeam,
            updatedAt: new Date(),
            updatedBy: access.accountId,
          },
        });
      }
      const was = new Map(
        before.map((row) => [row.category, `${row.teamId}:${row.keptToTeam}`]),
      );
      const changed = SUPPORT_ROUTABLE_CATEGORIES.filter((category) => {
        const now = routes.find((route) => route.category === category);
        return (
          (was.get(category) ?? null) !== (now ? `${now.teamId}:${now.keptToTeam}` : null)
        );
      });
      if (changed.length) {
        await this.audit(
          tx,
          access,
          'support_routing.updated',
          input.orgId,
          {
            categories: changed.join(', '),
            routed: routes.length,
            keptToTeam: routes
              .filter((route) => route.keptToTeam)
              .map((route) => route.category)
              .join(', '),
          },
          'organization',
        );
      }
    });
    return this.readRouting(input.orgId);
  }

  private async readRouting(orgId: string): Promise<SupportCategoryRouteVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{ category: string; team_id: string; kept_to_team: boolean }>
    >`
      select c.category, c.team_id, c.kept_to_team from public.support_category_teams c
        join public.staff_teams t on t.id = c.team_id and t.archived_at is null
       where c.org_id = ${orgId}::uuid`;
    const routed = new Map(rows.map((row) => [row.category, row]));
    return SUPPORT_ROUTABLE_CATEGORIES.map((category) => ({
      category,
      teamId: routed.get(category)?.team_id ?? null,
      keptToTeam: routed.get(category)?.kept_to_team ?? false,
    }));
  }

  async create(authUserId: string, body: unknown): Promise<StaffTeamVM> {
    const input = parseStaffTeamSave(body, { update: false });
    const access = await this.authorize(authUserId, input.orgId, 'teams.manage');
    if (
      input.learningSpaceIds.length ||
      input.familyIds.length ||
      input.tutorProfileIds.length
    ) {
      requireHeld(access, 'staff.assign');
    }
    const kind = input.kind ?? 'custom';
    const permissions = input.permissions ?? [];
    assertMayGive(access, permissions, 'give a team these permissions');
    this.assertMayChangeClassrooms(access, input.learningSpaceIds, []);
    await this.assertMembers(input.orgId, input.memberProfileIds, []);
    await this.assertClassrooms(input.orgId, input.learningSpaceIds, []);
    await this.assertFamilies(input.orgId, input.familyIds, []);
    await this.assertTutors(input.orgId, input.tutorProfileIds, []);
    try {
      const teamId = await this.prisma.$transaction(async (tx) => {
        const team = await tx.staffTeam.create({
          data: {
            orgId: input.orgId,
            name: input.name,
            description: input.description,
            kind,
            permissions,
            createdBy: access.accountId,
          },
          select: { id: true },
        });
        await this.replaceSets(tx, input, team.id, access.accountId);
        await this.audit(tx, access, 'staff_team.created', team.id, {
          name: input.name,
          members: input.memberProfileIds.length,
          classrooms: input.learningSpaceIds.length,
          families: input.familyIds.length,
          tutors: input.tutorProfileIds.length,
          ...(kind === 'custom' ? {} : { kind }),
          ...(permissions.length ? { permissions: permissions.join(', ') } : {}),
        });
        return team.id;
      });
      await this.tellAccessChanged(
        input.orgId,
        input.name,
        access,
        teamAccessChanges(
          { memberProfileIds: [], permissions: [] },
          { memberProfileIds: input.memberProfileIds, permissions },
          false,
        ),
      );
      return this.readTeam(input.orgId, teamId, access);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Another team already has this name');
      }
      throw error;
    }
  }

  async update(
    authUserId: string,
    teamIdInput: unknown,
    body: unknown,
  ): Promise<StaffTeamVM> {
    const teamId = uuidOf(teamIdInput, 'teamId');
    const input = parseStaffTeamSave(body, { update: true });
    await assertDedicatedStaffEnabled(authUserId);
    const access = await loadOrgAccess(authUserId, input.orgId);
    // What changed decides what it needs (ADR-037 §5); one of the two to start.
    if (
      !access.permissions.includes('teams.manage') &&
      !access.permissions.includes('staff.assign')
    ) {
      requireHeld(access, 'teams.manage');
    }
    const seesClassrooms = access.permissions.includes('classrooms.view');
    let accessChanges: TeamAccessChange[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        const [team] = await tx.$queryRaw<TeamRow[]>`
          select id, name, description, kind, permissions, updated_at
            from public.staff_teams
           where id = ${teamId}::uuid and org_id = ${input.orgId}::uuid
             and archived_at is null
           for update`;
        if (!team) throw new NotFoundException('Team not found');
        if (versionOf(team.updated_at) !== input.version) {
          throw new ConflictException(
            'Someone else changed this team. Reload it and try again.',
          );
        }
        const current = await this.currentSets(tx, input.orgId, teamId);
        // Without classrooms.view the classrooms aren't shown, so they stay as they are.
        const learningSpaceIds = seesClassrooms
          ? input.learningSpaceIds
          : current.learningSpaceIds;
        this.assertMayChangeClassrooms(
          access,
          learningSpaceIds,
          current.learningSpaceIds,
        );
        await this.assertMembers(
          input.orgId,
          input.memberProfileIds,
          current.memberProfileIds,
        );
        await this.assertClassrooms(
          input.orgId,
          learningSpaceIds,
          current.learningSpaceIds,
        );
        await this.assertFamilies(input.orgId, input.familyIds, current.familyIds);
        await this.assertTutors(
          input.orgId,
          input.tutorProfileIds,
          current.tutorProfileIds,
        );
        const kind = input.kind ?? team.kind;
        const permissions = input.permissions ?? team.permissions;
        const permissionsAdded = permissions.filter(
          (key) => !team.permissions.includes(key),
        );
        const permissionsRemoved = team.permissions.filter(
          (key) => !permissions.includes(key),
        );
        const grantsChanged =
          kind !== team.kind ||
          permissionsAdded.length > 0 ||
          permissionsRemoved.length > 0;
        const membersAdded = input.memberProfileIds.filter(
          (id) => !current.memberProfileIds.includes(id),
        );
        const membersRemoved = current.memberProfileIds.filter(
          (id) => !input.memberProfileIds.includes(id),
        );
        const looksAfterAdded =
          learningSpaceIds.some((id) => !current.learningSpaceIds.includes(id)) ||
          input.familyIds.some((id) => !current.familyIds.includes(id)) ||
          input.tutorProfileIds.some((id) => !current.tutorProfileIds.includes(id));
        const looksAfterChanged =
          !sameIds(learningSpaceIds, current.learningSpaceIds) ||
          !sameIds(input.familyIds, current.familyIds) ||
          !sameIds(input.tutorProfileIds, current.tutorProfileIds);
        if (
          team.name !== input.name ||
          (team.description ?? null) !== input.description ||
          membersAdded.length ||
          membersRemoved.length ||
          grantsChanged
        ) {
          requireHeld(access, 'teams.manage');
        }
        if (looksAfterChanged) requireHeld(access, 'staff.assign');
        // Nobody can hand out what they don't hold (ADR-037 §5).
        assertMayGive(
          access,
          [...permissionsAdded, ...permissionsRemoved],
          'change what this team may do',
        );
        if (membersAdded.length) {
          assertMayGive(access, permissions, 'add people to this team');
        }
        if (membersRemoved.length) {
          assertMayGive(
            access,
            [...new Set([...team.permissions, ...permissions])].filter(
              isOwnerGrantedPermissionKey,
            ) as StaffTeamPermissionKey[],
            'take people off this team',
          );
        }
        if (looksAfterAdded) {
          assertMayGive(access, permissions, 'give this team more to look after');
        }
        await tx.staffTeam.update({
          where: { id: teamId },
          data: {
            name: input.name,
            description: input.description,
            kind,
            permissions,
            updatedAt: new Date(),
          },
        });
        if (grantsChanged) {
          await this.audit(tx, access, 'staff_team.permissions_changed', teamId, {
            name: input.name,
            kind,
            ...(kind !== team.kind ? { previousKind: team.kind } : {}),
            ...(permissionsAdded.length ? { added: permissionsAdded.join(', ') } : {}),
            ...(permissionsRemoved.length
              ? { removed: permissionsRemoved.join(', ') }
              : {}),
          });
        }
        const changes = await this.replaceSets(
          tx,
          { ...input, learningSpaceIds },
          teamId,
          access.accountId,
          current,
        );
        await this.audit(tx, access, 'staff_team.updated', teamId, {
          name: input.name,
          ...(team.name !== input.name ? { previousName: team.name } : {}),
          ...changes,
        });
        accessChanges = teamAccessChanges(
          { memberProfileIds: current.memberProfileIds, permissions: team.permissions },
          { memberProfileIds: input.memberProfileIds, permissions },
          looksAfterChanged,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Another team already has this name');
      }
      throw error;
    }
    await this.tellAccessChanged(input.orgId, input.name, access, accessChanges);
    return this.readTeam(input.orgId, teamId, access);
  }

  async archive(
    authUserId: string,
    teamIdInput: unknown,
    orgIdInput: unknown,
  ): Promise<{ archived: true }> {
    const teamId = uuidOf(teamIdInput, 'teamId');
    const orgId = uuidOf(orgIdInput, 'orgId');
    const access = await this.authorize(authUserId, orgId, 'teams.manage');
    let ended: { name: string; changes: TeamAccessChange[] } | null = null;
    await this.prisma.$transaction(async (tx) => {
      const [granting] = await tx.$queryRaw<
        Array<{ permissions: StaffTeamPermissionKey[] }>
      >`
        select permissions from public.staff_teams
         where id = ${teamId}::uuid and org_id = ${orgId}::uuid and archived_at is null
           for update`;
      // Archiving ends a billing team's access too (ADR-037 §5).
      assertMayGive(
        access,
        (granting?.permissions ?? []).filter(isOwnerGrantedPermissionKey),
        'archive this team',
      );
      const [team] = await tx.$queryRaw<Array<{ name: string }>>`
        update public.staff_teams
           set archived_at = now(), archived_by = ${access.accountId}::uuid,
               updated_at = now()
         where id = ${teamId}::uuid and org_id = ${orgId}::uuid and archived_at is null
        returning name`;
      if (!team) throw new NotFoundException('Team not found');
      // New families and tutors stop joining it (§11, §13).
      const stopped = await tx.defaultFamilyTeam.deleteMany({
        where: { orgId, teamId },
      });
      const stoppedTutors = await tx.defaultTutorTeam.deleteMany({
        where: { orgId, teamId },
      });
      await this.audit(tx, access, 'staff_team.archived', teamId, {
        name: team.name,
        ...(stopped.count ? { newFamilies: 'stopped' } : {}),
        ...(stoppedTutors.count ? { newTutors: 'stopped' } : {}),
      });
      // Its members lose what it gave them.
      const members = await tx.staffTeamMember.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { staffProfileId: true },
      });
      ended = {
        name: team.name,
        changes: teamAccessChanges(
          {
            memberProfileIds: members.map((member) => member.staffProfileId),
            permissions: granting?.permissions ?? [],
          },
          { memberProfileIds: [], permissions: [] },
          false,
        ),
      };
    });
    if (ended) {
      const { name, changes } = ended as { name: string; changes: TeamAccessChange[] };
      await this.tellAccessChanged(orgId, name, access, changes);
    }
    return { archived: true };
  }

  /** After the save: a failed notice never undoes it. */
  private async tellAccessChanged(
    orgId: string,
    teamName: string,
    access: OrgAccessVM,
    changes: TeamAccessChange[],
  ) {
    try {
      await publishTeamAccessNotices(createSupabaseServiceClient(), {
        orgId,
        teamName,
        actorAccountId: access.accountId,
        changes,
      });
    } catch (error) {
      this.logger.warn(
        `Could not tell people their team access changed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private assertMayChangeClassrooms(
    access: OrgAccessVM,
    next: readonly string[],
    current: readonly string[],
  ) {
    const same =
      next.length === current.length && next.every((id) => current.includes(id));
    if (!same && !access.permissions.includes('classrooms.view')) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['classrooms.view'].label} permission required`,
      );
    }
  }

  /** New members must be people who can be assigned work (ADR-029's candidates). */
  private async assertMembers(
    orgId: string,
    next: readonly string[],
    current: readonly string[],
  ) {
    const added = next.filter((id) => !current.includes(id));
    if (!added.length) return;
    const candidates = new Set(
      (await listOrgAdminMembers(createSupabaseServiceClient(), orgId)).map(
        (member) => member.profileId,
      ),
    );
    if (added.some((id) => !candidates.has(id))) {
      throw new BadRequestException(
        'Only owners, admins and staff of this organization can be on a team',
      );
    }
  }

  private async assertClassrooms(
    orgId: string,
    next: readonly string[],
    current: readonly string[],
  ) {
    const added = next.filter((id) => !current.includes(id));
    if (!added.length) return;
    const [{ count }] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from public.learning_spaces
       where org_id = ${orgId}::uuid and id = any(${added}::uuid[])
         and deleted_at is null and status <> 'archived'`;
    if (count !== added.length) throw new NotFoundException('Classroom not found');
  }

  private async assertFamilies(
    orgId: string,
    next: readonly string[],
    current: readonly string[],
  ) {
    const added = next.filter((id) => !current.includes(id));
    if (!added.length) return;
    const [{ count }] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from public.families
       where org_id = ${orgId}::uuid and id = any(${added}::uuid[]) and deleted_at is null`;
    if (count !== added.length) throw new NotFoundException('Family not found');
  }

  /** Tutors are looked after by a team (§7), never members of it. */
  private async assertTutors(
    orgId: string,
    next: readonly string[],
    current: readonly string[],
  ) {
    const added = next.filter((id) => !current.includes(id));
    if (!added.length) return;
    const [{ count }] = await this.prisma.$queryRaw<Array<{ count: number }>>`
      select count(*)::int as count from public.profiles
       where org_id = ${orgId}::uuid and id = any(${added}::uuid[])
         and kind = 'educator' and deleted_at is null`;
    if (count !== added.length) throw new NotFoundException('Tutor not found');
  }

  private async currentSets(db: Db, orgId: string, teamId: string): Promise<TeamSets> {
    const [members, classrooms, families, tutors] = await Promise.all([
      db.staffTeamMember.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { staffProfileId: true },
      }),
      db.staffTeamClassroom.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { learningSpaceId: true },
      }),
      db.staffTeamFamily.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { familyId: true },
      }),
      db.staffTeamTutor.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { tutorProfileId: true },
      }),
    ]);
    return {
      memberProfileIds: members.map((row) => row.staffProfileId),
      learningSpaceIds: classrooms.map((row) => row.learningSpaceId),
      familyIds: families.map((row) => row.familyId),
      tutorProfileIds: tutors.map((row) => row.tutorProfileId),
    };
  }

  /** Ends what was removed and adds what is new, so the rows that ended are a history. */
  private async replaceSets(
    tx: Prisma.TransactionClient,
    input: Pick<StaffTeamSavePayload, 'orgId'> & TeamSets,
    teamId: string,
    actorAccountId: string,
    current: TeamSets = NO_SETS,
  ) {
    const now = new Date();
    const diff = (next: readonly string[], before: readonly string[]) => ({
      added: next.filter((id) => !before.includes(id)),
      removed: before.filter((id) => !next.includes(id)),
    });
    const members = diff(input.memberProfileIds, current.memberProfileIds);
    const classrooms = diff(input.learningSpaceIds, current.learningSpaceIds);
    const families = diff(input.familyIds, current.familyIds);
    const tutors = diff(input.tutorProfileIds, current.tutorProfileIds);
    const ended = { endedAt: now, endedBy: actorAccountId };
    const base = { orgId: input.orgId, teamId, createdBy: actorAccountId };
    if (families.removed.length)
      await tx.staffTeamFamily.updateMany({
        where: {
          orgId: input.orgId,
          teamId,
          endedAt: null,
          familyId: { in: families.removed },
        },
        data: ended,
      });
    if (families.added.length)
      await tx.staffTeamFamily.createMany({
        data: families.added.map((familyId) => ({ ...base, familyId })),
      });
    if (tutors.removed.length)
      await tx.staffTeamTutor.updateMany({
        where: {
          orgId: input.orgId,
          teamId,
          endedAt: null,
          tutorProfileId: { in: tutors.removed },
        },
        data: ended,
      });
    if (tutors.added.length)
      await tx.staffTeamTutor.createMany({
        data: tutors.added.map((tutorProfileId) => ({ ...base, tutorProfileId })),
      });
    if (members.removed.length)
      await tx.staffTeamMember.updateMany({
        where: {
          orgId: input.orgId,
          teamId,
          endedAt: null,
          staffProfileId: { in: members.removed },
        },
        data: { endedAt: now, endedBy: actorAccountId },
      });
    if (members.added.length)
      await tx.staffTeamMember.createMany({
        data: members.added.map((staffProfileId) => ({
          orgId: input.orgId,
          teamId,
          staffProfileId,
          createdBy: actorAccountId,
        })),
      });
    if (classrooms.removed.length)
      await tx.staffTeamClassroom.updateMany({
        where: {
          orgId: input.orgId,
          teamId,
          endedAt: null,
          learningSpaceId: { in: classrooms.removed },
        },
        data: { endedAt: now, endedBy: actorAccountId },
      });
    if (classrooms.added.length)
      await tx.staffTeamClassroom.createMany({
        data: classrooms.added.map((learningSpaceId) => ({
          orgId: input.orgId,
          teamId,
          learningSpaceId,
          createdBy: actorAccountId,
        })),
      });
    return {
      membersAdded: members.added.length,
      membersRemoved: members.removed.length,
      classroomsAdded: classrooms.added.length,
      classroomsRemoved: classrooms.removed.length,
      familiesAdded: families.added.length,
      familiesRemoved: families.removed.length,
      tutorsAdded: tutors.added.length,
      tutorsRemoved: tutors.removed.length,
    };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    access: OrgAccessVM,
    action:
      | 'staff_team.created'
      | 'staff_team.updated'
      | 'staff_team.archived'
      | 'support_routing.updated'
      | 'staff_team.new_families'
      | 'staff_team.new_tutors'
      | 'staff_team.permissions_changed',
    targetId: string,
    details: Record<string, string | number>,
    targetType: 'staff_team' | 'organization' = 'staff_team',
  ) {
    const context = getRequestContext();
    await tx.auditEvent.create({
      data: {
        orgId: access.orgId,
        actorKind: 'account',
        actorAccountId: access.accountId,
        action,
        targetType,
        targetId,
        details,
        source: 'api',
        requestId: context?.requestId ?? null,
      },
    });
  }

  private async readTeam(
    orgId: string,
    teamId: string,
    access: OrgAccessVM,
  ): Promise<StaffTeamVM> {
    const [team] = await this.readTeams(this.prisma, orgId, {
      seesClassrooms: access.permissions.includes('classrooms.view'),
      teamId,
    });
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  private async readTeams(
    db: Db,
    orgId: string,
    options: { seesClassrooms: boolean; teamId?: string },
  ): Promise<StaffTeamVM[]> {
    const teams = await db.$queryRaw<TeamRow[]>`
      select id, name, description, kind, permissions, updated_at from public.staff_teams
       where org_id = ${orgId}::uuid and archived_at is null
         and (${options.teamId ?? null}::uuid is null or id = ${options.teamId ?? null}::uuid)
       order by lower(name), id`;
    if (!teams.length) return [];
    const ids = teams.map((team) => team.id);
    const [members, classrooms, families, tutors] = await Promise.all([
      db.$queryRaw<MemberRow[]>`
        select m.team_id, p.id, p.display_name, p.first_name, p.last_name, p.avatar_url,
               public.is_active_org_staff(${orgId}::uuid, p.id) as active
          from public.staff_team_members m
          join public.profiles p on p.id = m.staff_profile_id and p.org_id = m.org_id
         where m.org_id = ${orgId}::uuid and m.ended_at is null
           and m.team_id = any(${ids}::uuid[])
         order by lower(coalesce(p.display_name, p.first_name, '')), p.id`,
      options.seesClassrooms
        ? db.$queryRaw<ClassroomRow[]>`
            select c.team_id, l.id, l.title, l.subject
              from public.staff_team_classrooms c
              join public.learning_spaces l on l.id = c.learning_space_id
             where c.org_id = ${orgId}::uuid and c.ended_at is null
               and c.team_id = any(${ids}::uuid[])
               and l.deleted_at is null and l.status <> 'archived'
             order by lower(l.title), l.id`
        : Promise.resolve([] as ClassroomRow[]),
      db.$queryRaw<FamilyRow[]>`
        select tf.team_id, f.id, f.display_name
          from public.staff_team_families tf
          join public.families f on f.id = tf.family_id and f.org_id = tf.org_id
         where tf.org_id = ${orgId}::uuid and tf.ended_at is null
           and tf.team_id = any(${ids}::uuid[]) and f.deleted_at is null
         order by lower(f.display_name), f.id`,
      db.$queryRaw<TutorRow[]>`
        select tt.team_id, p.id, p.display_name, p.first_name, p.last_name, p.avatar_url
          from public.staff_team_tutors tt
          join public.profiles p on p.id = tt.tutor_profile_id and p.org_id = tt.org_id
         where tt.org_id = ${orgId}::uuid and tt.ended_at is null
           and tt.team_id = any(${ids}::uuid[]) and p.deleted_at is null
         order by lower(coalesce(p.display_name, p.first_name, '')), p.id`,
    ]);
    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      description: team.description,
      members: members
        .filter((row) => row.team_id === team.id)
        .map((row) => ({
          profileId: row.id,
          displayName: participantDisplayName(row),
          avatarUrl: avatarOf(row.avatar_url),
          active: row.active,
        })),
      classrooms: classrooms
        .filter((row) => row.team_id === team.id)
        .map((row) => ({
          learningSpaceId: row.id,
          title: row.title,
          subject: row.subject,
        })),
      families: families.filter((row) => row.team_id === team.id).map(familyOf),
      tutors: tutors.filter((row) => row.team_id === team.id).map(tutorOf),
      kind: team.kind,
      permissions: team.permissions,
      version: versionOf(team.updated_at),
    }));
  }

  private async classroomOptions(orgId: string): Promise<StaffTeamClassroomVM[]> {
    const rows = await this.prisma.$queryRaw<Omit<ClassroomRow, 'team_id'>[]>`
      select id, title, subject from public.learning_spaces
       where org_id = ${orgId}::uuid and deleted_at is null and status <> 'archived'
       order by lower(title), id`;
    return rows.map((row) => ({
      learningSpaceId: row.id,
      title: row.title,
      subject: row.subject,
    }));
  }

  /** Families, each with the classrooms its parents or children are in now (§8). */
  private async familyOptions(orgId: string): Promise<StaffTeamFamilyOptionVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<Omit<FamilyRow, 'team_id'> & { classroom_ids: string[] }>
    >`
      select f.id, f.display_name,
             coalesce(array_agg(distinct ls.id) filter (where ls.id is not null),
                      '{}')::text[] as classroom_ids
        from public.families f
        left join public.family_links l on l.family_id = f.id and l.deleted_at is null
        left join public.profiles p
          on p.org_id = f.org_id and p.deleted_at is null
         and ((p.kind = 'guardian' and p.account_id = l.guardian_account_id)
              or (p.kind = 'child' and p.account_id = l.child_account_id))
        left join public.learning_space_participants sp
          on sp.profile_id = p.id and sp.org_id = f.org_id and sp.deleted_at is null
        left join public.learning_spaces ls
          on ls.id = sp.learning_space_id and ls.deleted_at is null and ls.status <> 'archived'
       where f.org_id = ${orgId}::uuid and f.deleted_at is null
       group by f.id, f.display_name
       order by lower(f.display_name), f.id`;
    return rows.map((row) => ({ ...familyOf(row), classroomIds: row.classroom_ids }));
  }

  /** Tutors, each with the classrooms they are in now (§8). */
  private async tutorOptions(orgId: string): Promise<StaffTeamTutorOptionVM[]> {
    const rows = await this.prisma.$queryRaw<
      Array<Omit<TutorRow, 'team_id'> & { classroom_ids: string[] }>
    >`
      select p.id, p.display_name, p.first_name, p.last_name, p.avatar_url,
             coalesce(array_agg(distinct ls.id) filter (where ls.id is not null),
                      '{}')::text[] as classroom_ids
        from public.profiles p
        left join public.learning_space_participants sp
          on sp.profile_id = p.id and sp.org_id = p.org_id and sp.deleted_at is null
        left join public.learning_spaces ls
          on ls.id = sp.learning_space_id and ls.deleted_at is null and ls.status <> 'archived'
       where p.org_id = ${orgId}::uuid and p.kind = 'educator' and p.deleted_at is null
       group by p.id
       order by lower(coalesce(p.display_name, p.first_name, '')), p.id`;
    return rows.map((row) => ({ ...tutorOf(row), classroomIds: row.classroom_ids }));
  }
}
