import { ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  type OrgAccessVM,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { loadOrgAccess } from './org-access';

/**
 * ADR-037: a permission holds on a record when the role grants it (everywhere) or a team
 * the person is on grants it and looks after the record (only there). A check without a
 * record (requireOrgPermission) never counts teams.
 */
export type PermissionTarget =
  | { classroomId: string }
  | { scheduleId: string }
  | { channelId: string }
  | { familyId: string }
  | { tutorProfileId: string };

export type TeamTargetKind = 'classroom' | 'family' | 'tutor';

/** Everything (the role grants it), or only these records (through teams). */
export type PermissionScope = { all: true } | { all: false; ids: string[] };

function denied(permission: OrgPermissionKey): never {
  throw new ForbiddenException(
    `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
  );
}

/**
 * A schedule belongs to the classroom it was made for, a channel to the classroom whose
 * channel it is; others belong to no classroom, so only the role counts.
 */
async function resolveTarget(
  orgId: string,
  target: PermissionTarget,
): Promise<{ kind: TeamTargetKind; id: string } | null> {
  if ('classroomId' in target) return { kind: 'classroom', id: target.classroomId };
  if ('familyId' in target) return { kind: 'family', id: target.familyId };
  if ('tutorProfileId' in target) return { kind: 'tutor', id: target.tutorProfileId };
  if ('channelId' in target) {
    const { data, error } = await createSupabaseServiceClient()
      .from('learning_space_channels')
      .select('learning_space_id')
      .eq('org_id', orgId)
      .eq('channel_id', target.channelId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ learning_space_id: string }>();
    if (error) throw new InternalServerErrorException('Could not load the channel');
    return data ? { kind: 'classroom', id: data.learning_space_id } : null;
  }
  const { data, error } = await createSupabaseServiceClient()
    .from('class_schedules')
    .select('source_learning_space_id')
    .eq('org_id', orgId)
    .eq('id', target.scheduleId)
    .maybeSingle<{ source_learning_space_id: string | null }>();
  if (error) throw new InternalServerErrorException('Could not load the schedule');
  return data?.source_learning_space_id
    ? { kind: 'classroom', id: data.source_learning_space_id }
    : null;
}

/** Whether the person may use `permission` on this record. */
export async function holdsPermissionOn(
  authUserId: string,
  access: OrgAccessVM,
  permission: OrgPermissionKey,
  target: PermissionTarget,
): Promise<boolean> {
  if (access.permissions.includes(permission)) return true;
  if (!access.teamPermissions?.includes(permission)) return false;
  const resolved = await resolveTarget(access.orgId, target);
  if (!resolved) return false;
  const { data, error } = await createSupabaseServiceClient().rpc(
    'has_permission_on_for_user',
    {
      _org_id: access.orgId,
      _auth_user_id: authUserId,
      _permission: permission,
      _target_kind: resolved.kind,
      _target_id: resolved.id,
    },
  );
  if (error) throw new InternalServerErrorException('Could not check team permissions');
  return data === true;
}

/** Throws unless the role or some team grants `permission`: the gate before a lookup. */
export function assertMayHoldSomewhere(
  access: OrgAccessVM,
  permission: OrgPermissionKey,
): void {
  if (
    !access.permissions.includes(permission) &&
    !access.teamPermissions?.includes(permission)
  )
    denied(permission);
}

/** Throws unless the person may use `permission` on this record. */
export async function assertPermissionOn(
  authUserId: string,
  access: OrgAccessVM,
  permission: OrgPermissionKey,
  target: PermissionTarget,
): Promise<void> {
  if (!(await holdsPermissionOn(authUserId, access, permission, target)))
    denied(permission);
}

/** requireOrgPermission for one record: the role, or a team that looks after it. */
export async function requireOrgPermissionOn(
  authUserId: string,
  orgId: string,
  permission: OrgPermissionKey,
  target: PermissionTarget,
  options?: { includePrimaryRole?: boolean },
): Promise<OrgAccessVM> {
  const access = await loadOrgAccess(authUserId, orgId, options);
  await assertPermissionOn(authUserId, access, permission, target);
  return access;
}

/** The records of one kind the person may use `permission` on. */
export async function permissionScope(
  authUserId: string,
  access: OrgAccessVM,
  permission: OrgPermissionKey,
  kind: TeamTargetKind,
): Promise<PermissionScope> {
  if (access.permissions.includes(permission)) return { all: true };
  if (!access.teamPermissions?.includes(permission)) return { all: false, ids: [] };
  const { data, error } = await createSupabaseServiceClient().rpc('team_scope_for_user', {
    _org_id: access.orgId,
    _auth_user_id: authUserId,
    _permission: permission,
    _target_kind: kind,
  });
  if (error) throw new InternalServerErrorException('Could not load team scope');
  return { all: false, ids: ((data as string[] | null) ?? []).filter(Boolean) };
}

/**
 * For a list: throws unless the role or some team grants `permission`, and returns what
 * the list may show.
 */
export async function requireOrgPermissionScope(
  authUserId: string,
  orgId: string,
  permission: OrgPermissionKey,
  kind: TeamTargetKind,
): Promise<{ access: OrgAccessVM; scope: PermissionScope }> {
  const access = await loadOrgAccess(authUserId, orgId);
  assertMayHoldSomewhere(access, permission);
  return { access, scope: await permissionScope(authUserId, access, permission, kind) };
}

/** Whether a record is in scope. */
export function inScope(scope: PermissionScope, id: string | null | undefined): boolean {
  return scope.all || (!!id && scope.ids.includes(id));
}
