import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  ORG_ADMIN_ROLE_KEYS,
  ORG_PERMISSION_DETAILS,
  type OrgAccessVM,
  type OrgPermissionKey,
  type StaffAssignmentRole,
  type StaffAwayPeriodVM,
  type StaffHandoverItemVM,
  type StaffHandoverPayload,
  type StaffHandoverResult,
  type StaffHandoverVM,
} from '@iconicedu/shared-types';
import { loadOrgAccess, requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import {
  publishContactChangedNotices,
  publishStaffHandoverNotice,
} from '@iconicedu/api/lib/staff-assignments/staff-assignment-notices';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import { uuidOf } from './staff-assignments.service';

const HANDOVER_MAX = 2000;

function fail(error: { code?: string; message: string }): never {
  if (error.code === 'PT409') throw new ConflictException(error.message);
  if (error.code === 'P0002') throw new NotFoundException(error.message);
  if (error.code === 'P0001') throw new BadRequestException(error.message);
  throw new InternalServerErrorException('Could not save this change');
}

/** A calendar day, not a moment: `2026-02-30` is refused, not moved to March. */
export function dayOf(value: unknown, name: string): string {
  const parsed =
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00Z`)
      : null;
  if (
    !parsed ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(`${name} must be a date like 2026-01-31`);
  }
  return value as string;
}

export function parseHandover(body: unknown): StaffHandoverPayload {
  const input = (body ?? {}) as Record<string, unknown>;
  const ids = (name: 'assignmentIds' | 'requestIds') => {
    const value = input[name];
    if (!Array.isArray(value) || value.length > HANDOVER_MAX) {
      throw new BadRequestException(
        `${name} must be a list of up to ${HANDOVER_MAX} ids`,
      );
    }
    return [...new Set(value.map((id) => uuidOf(id, name)))];
  };
  const parsed = {
    orgId: uuidOf(input.orgId, 'orgId'),
    accountId: uuidOf(input.accountId, 'accountId'),
    toProfileId: uuidOf(input.toProfileId, 'toProfileId'),
    assignmentIds: ids('assignmentIds'),
    requestIds: ids('requestIds'),
  };
  if (!parsed.assignmentIds.length && !parsed.requestIds.length) {
    throw new BadRequestException('Choose something to hand over');
  }
  return parsed;
}

/** Someone's days away that aren't over, soonest first. */
export function listAwayPeriods(
  prisma: PrismaService,
  orgId: string,
  accountId: string,
): Promise<StaffAwayPeriodVM[]> {
  return prisma.$queryRaw<StaffAwayPeriodVM[]>`
    select id, starts_on::text as "from", ends_on::text as "to"
      from public.staff_away_periods
     where org_id = ${orgId}::uuid and account_id = ${accountId}::uuid and ends_at > now()
     order by starts_at, id`;
}

/** Cover for people who are away, and handover from people who leave (ADR-029). */
@Injectable()
export class StaffCoverService {
  constructor(private readonly prisma: PrismaService) {}

  async addAway(authUserId: string, body: unknown): Promise<StaffAwayPeriodVM[]> {
    const input = (body ?? {}) as Record<string, unknown>;
    const orgId = uuidOf(input.orgId, 'orgId');
    const from = dayOf(input.from, 'from');
    const to = dayOf(input.to, 'to');
    const access = await this.staffAccess(authUserId, orgId);
    const accountId =
      input.accountId === undefined
        ? access.accountId
        : uuidOf(input.accountId, 'accountId');
    this.assertMaySetAway(access, accountId);
    const { error } = await createSupabaseServiceClient().rpc('add_staff_away_period', {
      p_org_id: orgId,
      p_account_id: accountId,
      p_starts_on: from,
      p_ends_on: to,
      p_actor_account_id: access.accountId,
    });
    if (error) fail(error);
    return listAwayPeriods(this.prisma, orgId, accountId);
  }

  async removeAway(
    authUserId: string,
    orgIdInput: unknown,
    periodIdInput: unknown,
  ): Promise<StaffAwayPeriodVM[]> {
    const orgId = uuidOf(orgIdInput, 'orgId');
    const periodId = uuidOf(periodIdInput, 'id');
    const access = await this.staffAccess(authUserId, orgId);
    const [period] = await this.prisma.$queryRaw<Array<{ account_id: string }>>`
      select account_id from public.staff_away_periods
       where id = ${periodId}::uuid and org_id = ${orgId}::uuid`;
    if (!period) throw new NotFoundException('These days away were already removed');
    this.assertMaySetAway(access, period.account_id);
    const { error } = await createSupabaseServiceClient().rpc(
      'remove_staff_away_period',
      { p_org_id: orgId, p_period_id: periodId, p_actor_account_id: access.accountId },
    );
    if (error) fail(error);
    return listAwayPeriods(this.prisma, orgId, period.account_id);
  }

  /** What would move, so it can be shown first. */
  async handover(
    authUserId: string,
    query: { orgId?: unknown; accountId?: unknown },
  ): Promise<StaffHandoverVM> {
    const orgId = uuidOf(query.orgId, 'orgId');
    const accountId = uuidOf(query.accountId, 'accountId');
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, orgId, 'staff.assign');
    const can = (key: OrgPermissionKey) => access.permissions.includes(key);
    const [person] = await this.prisma.$queryRaw<
      Array<{
        display_name: string | null;
        first_name: string | null;
        last_name: string | null;
      }>
    >`
      select display_name, first_name, last_name from public.profiles
       where org_id = ${orgId}::uuid and account_id = ${accountId}::uuid
       order by kind <> 'staff', created_at limit 1`;
    if (!person) throw new NotFoundException('Person not found');
    const [items, requests] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          id: string;
          family_id: string | null;
          target_id: string;
          name: string;
          role: StaffAssignmentRole;
        }>
      >`
        select s.id, s.family_id, coalesce(f.id, l.id) as target_id, s.role,
               coalesce(f.display_name, l.title) as name
          from public.staff_assignments s
          join public.profiles p on p.id = s.staff_profile_id
          left join public.families f on f.id = s.family_id and f.deleted_at is null
          left join public.learning_spaces l
            on l.id = s.learning_space_id and l.deleted_at is null and l.status <> 'archived'
         where s.org_id = ${orgId}::uuid and s.ended_at is null
           and p.account_id = ${accountId}::uuid and coalesce(f.id, l.id) is not null
         order by s.role <> 'lead', lower(coalesce(f.display_name, l.title)), s.id`,
      this.prisma.$queryRaw<StaffHandoverVM['requests']>`
        select r.id, r.category = 'confidential' as confidential,
               public.profile_family_ids(r.org_id, array[r.requester_profile_id])
                 as "familyIds"
          from public.support_requests r
          join public.profiles p on p.id = r.assignee_profile_id
         where r.org_id = ${orgId}::uuid and r.status <> 'resolved'
           and p.account_id = ${accountId}::uuid
           and (r.category <> 'confidential' or ${can('support.confidential')})
         order by r.created_at, r.id`,
    ]);
    const itemsOf = (family: boolean): StaffHandoverItemVM[] =>
      items
        .filter((item) => Boolean(item.family_id) === family)
        .map((item) => ({
          assignmentId: item.id,
          targetId: item.target_id,
          name: item.name,
          role: item.role,
        }));
    return {
      displayName: participantDisplayName(person),
      families: can('users.view') ? itemsOf(true) : null,
      classrooms: can('classrooms.view') ? itemsOf(false) : null,
      requests,
    };
  }

  async handOver(authUserId: string, body: unknown): Promise<StaffHandoverResult> {
    const input = parseHandover(body);
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, input.orgId, 'staff.assign');
    await this.assertMaySee(access, input);
    const [actor] = await this.prisma.$queryRaw<Array<{ id: string }>>`
      select id from public.profiles
       where org_id = ${input.orgId}::uuid and account_id = ${access.accountId}::uuid
         and deleted_at is null
       order by kind <> 'staff', created_at limit 1`;
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase
      .rpc('hand_over_staff_work', {
        p_org_id: input.orgId,
        p_from_account_id: input.accountId,
        p_to_profile_id: input.toProfileId,
        p_assignment_ids: input.assignmentIds,
        p_request_ids: input.requestIds,
        p_actor_account_id: access.accountId,
        p_actor_profile_id: actor?.id ?? null,
      })
      .returns<StaffHandoverResult[]>();
    if (error) fail(error);
    const moved = (data as StaffHandoverResult[])[0]!;
    const [to] = await this.prisma.$queryRaw<Array<{ account_id: string }>>`
      select account_id from public.profiles where id = ${input.toProfileId}::uuid`;
    // Nobody needs telling what they just did.
    if (to?.account_id !== access.accountId) {
      await publishStaffHandoverNotice(supabase, {
        orgId: input.orgId,
        toProfileId: input.toProfileId,
        moved,
      });
    }
    const [led] = await this.prisma.$queryRaw<
      Array<{ families: string[]; classrooms: string[] }>
    >`
      select coalesce(array_agg(family_id::text) filter (where family_id is not null), '{}')
               as families,
             coalesce(array_agg(learning_space_id::text)
               filter (where learning_space_id is not null), '{}') as classrooms
        from public.staff_assignments
       where org_id = ${input.orgId}::uuid and role = 'lead'
         and id = any(${input.assignmentIds}::uuid[])`;
    await publishContactChangedNotices(supabase, {
      orgId: input.orgId,
      staffProfileId: input.toProfileId,
      familyIds: led?.families ?? [],
      learningSpaceIds: led?.classrooms ?? [],
    });
    return moved;
  }

  /** Nobody moves what they can't see, or learns of a confidential request by its id. */
  private async assertMaySee(access: OrgAccessVM, input: StaffHandoverPayload) {
    const kinds = await this.prisma.$queryRaw<Array<{ family: boolean }>>`
      select distinct family_id is not null as family from public.staff_assignments
       where org_id = ${input.orgId}::uuid and id = any(${input.assignmentIds}::uuid[])`;
    for (const { family } of kinds) {
      const key = family ? 'users.view' : 'classrooms.view';
      if (!access.permissions.includes(key)) {
        throw new ForbiddenException(
          `${ORG_PERMISSION_DETAILS[key].label} permission required`,
        );
      }
    }
    if (access.permissions.includes('support.confidential')) return;
    const hidden = await this.prisma.$queryRaw<unknown[]>`
      select 1 from public.support_requests
       where org_id = ${input.orgId}::uuid and category = 'confidential'
         and id = any(${input.requestIds}::uuid[]) limit 1`;
    if (hidden.length) {
      throw new ConflictException(
        'Their open requests have changed. Reload to see them now.',
      );
    }
  }

  private async staffAccess(authUserId: string, orgId: string): Promise<OrgAccessVM> {
    await assertDedicatedStaffEnabled(authUserId);
    const access = await loadOrgAccess(authUserId, orgId);
    if (
      !access.roles.some((role) =>
        (ORG_ADMIN_ROLE_KEYS as readonly string[]).includes(role),
      )
    ) {
      throw new ForbiddenException('Staff access required');
    }
    return access;
  }

  private assertMaySetAway(access: OrgAccessVM, accountId: string) {
    if (accountId !== access.accountId && !access.permissions.includes('staff.assign')) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['staff.assign'].label} permission required`,
      );
    }
  }
}
