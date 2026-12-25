import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ORG_PERMISSION_DETAILS,
  STAFF_TEAM_CLASSROOMS_MAX,
  STAFF_TEAM_DESCRIPTION_MAX,
  STAFF_TEAM_MEMBERS_MAX,
  STAFF_TEAM_NAME_MAX,
  type OrgAccessVM,
  type OrgPermissionKey,
  type StaffTeamClassroomVM,
  type StaffTeamSavePayload,
  type StaffTeamVM,
  type StaffTeamsResponse,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { listOrgAdminMembers } from '@iconicedu/api/lib/org/permission-holders';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { uuidOf } from '@iconicedu/api/modules/staff-assignments/staff-assignments.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';
import { getRequestContext } from '@iconicedu/api/observability/request-context';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

type TeamRow = {
  id: string;
  name: string;
  description: string | null;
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
    ...(options.update ? { version: input.version as string } : {}),
  };
}

const versionOf = (updatedAt: Date) => updatedAt.toISOString();

function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return true;
    if (error.code === 'P2010')
      return String((error.meta as { code?: unknown } | undefined)?.code) === '23505';
  }
  return /23505|unique constraint/i.test(error instanceof Error ? error.message : '');
}

/**
 * Staff teams (ADR-036). A team's members count as the team of every classroom it
 * has, through `dedicated_staff()`; nothing is copied onto the classrooms.
 */
@Injectable()
export class StaffTeamsService {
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
    const canManage = access.permissions.includes('staff.assign');
    const [teams, classroomOptions] = await Promise.all([
      this.readTeams(this.prisma, orgId, { seesClassrooms }),
      canManage && seesClassrooms ? this.classroomOptions(orgId) : null,
    ]);
    return { teams, canManage, classroomOptions };
  }

  async create(authUserId: string, body: unknown): Promise<StaffTeamVM> {
    const input = parseStaffTeamSave(body, { update: false });
    const access = await this.authorize(authUserId, input.orgId, 'staff.assign');
    this.assertMayChangeClassrooms(access, input.learningSpaceIds, []);
    await this.assertMembers(input.orgId, input.memberProfileIds, []);
    await this.assertClassrooms(input.orgId, input.learningSpaceIds, []);
    try {
      const teamId = await this.prisma.$transaction(async (tx) => {
        const team = await tx.staffTeam.create({
          data: {
            orgId: input.orgId,
            name: input.name,
            description: input.description,
            createdBy: access.accountId,
          },
          select: { id: true },
        });
        await this.replaceSets(tx, input, team.id, access.accountId);
        await this.audit(tx, access, 'staff_team.created', team.id, {
          name: input.name,
          members: input.memberProfileIds.length,
          classrooms: input.learningSpaceIds.length,
        });
        return team.id;
      });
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
    const access = await this.authorize(authUserId, input.orgId, 'staff.assign');
    const seesClassrooms = access.permissions.includes('classrooms.view');
    try {
      await this.prisma.$transaction(async (tx) => {
        const [team] = await tx.$queryRaw<TeamRow[]>`
          select id, name, description, updated_at from public.staff_teams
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
        await tx.staffTeam.update({
          where: { id: teamId },
          data: {
            name: input.name,
            description: input.description,
            updatedAt: new Date(),
          },
        });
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
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Another team already has this name');
      }
      throw error;
    }
    return this.readTeam(input.orgId, teamId, access);
  }

  async archive(
    authUserId: string,
    teamIdInput: unknown,
    orgIdInput: unknown,
  ): Promise<{ archived: true }> {
    const teamId = uuidOf(teamIdInput, 'teamId');
    const orgId = uuidOf(orgIdInput, 'orgId');
    const access = await this.authorize(authUserId, orgId, 'staff.assign');
    await this.prisma.$transaction(async (tx) => {
      const [team] = await tx.$queryRaw<Array<{ name: string }>>`
        update public.staff_teams
           set archived_at = now(), archived_by = ${access.accountId}::uuid,
               updated_at = now()
         where id = ${teamId}::uuid and org_id = ${orgId}::uuid and archived_at is null
        returning name`;
      if (!team) throw new NotFoundException('Team not found');
      await this.audit(tx, access, 'staff_team.archived', teamId, { name: team.name });
    });
    return { archived: true };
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

  private async currentSets(db: Db, orgId: string, teamId: string) {
    const [members, classrooms] = await Promise.all([
      db.staffTeamMember.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { staffProfileId: true },
      }),
      db.staffTeamClassroom.findMany({
        where: { orgId, teamId, endedAt: null },
        select: { learningSpaceId: true },
      }),
    ]);
    return {
      memberProfileIds: members.map((row) => row.staffProfileId),
      learningSpaceIds: classrooms.map((row) => row.learningSpaceId),
    };
  }

  /** Ends what was removed and adds what is new, so the rows that ended are a history. */
  private async replaceSets(
    tx: Prisma.TransactionClient,
    input: Pick<StaffTeamSavePayload, 'orgId' | 'memberProfileIds' | 'learningSpaceIds'>,
    teamId: string,
    actorAccountId: string,
    current = { memberProfileIds: [] as string[], learningSpaceIds: [] as string[] },
  ) {
    const now = new Date();
    const diff = (next: readonly string[], before: readonly string[]) => ({
      added: next.filter((id) => !before.includes(id)),
      removed: before.filter((id) => !next.includes(id)),
    });
    const members = diff(input.memberProfileIds, current.memberProfileIds);
    const classrooms = diff(input.learningSpaceIds, current.learningSpaceIds);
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
    };
  }

  private async audit(
    tx: Prisma.TransactionClient,
    access: OrgAccessVM,
    action: 'staff_team.created' | 'staff_team.updated' | 'staff_team.archived',
    teamId: string,
    details: Record<string, string | number>,
  ) {
    const context = getRequestContext();
    await tx.auditEvent.create({
      data: {
        orgId: access.orgId,
        actorKind: 'account',
        actorAccountId: access.accountId,
        action,
        targetType: 'staff_team',
        targetId: teamId,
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
      select id, name, description, updated_at from public.staff_teams
       where org_id = ${orgId}::uuid and archived_at is null
         and (${options.teamId ?? null}::uuid is null or id = ${options.teamId ?? null}::uuid)
       order by lower(name), id`;
    if (!teams.length) return [];
    const ids = teams.map((team) => team.id);
    const [members, classrooms] = await Promise.all([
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
}
