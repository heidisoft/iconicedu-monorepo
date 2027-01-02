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
  | { tutorProfileId: string }
  /** A person: in scope through their family, or as a tutor (ADR-037 step 3). */
  | { accountId: string };

export type TeamTargetKind = 'classroom' | 'family' | 'tutor';

/** Everything (the role grants it), or only these records (through teams). */
export type PermissionScope = { all: true } | { all: false; ids: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function denied(permission: OrgPermissionKey): never {
  throw new ForbiddenException(
    `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
  );
}

/**
 * A schedule belongs to the classroom it was made for, a channel to the classroom whose
 * channel it is; others belong to no classroom, so only the role counts.
 */
async function resolveTargets(
  orgId: string,
  target: PermissionTarget,
): Promise<Array<{ kind: TeamTargetKind; id: string }>> {
  if ('accountId' in target) return accountRecords(orgId, target.accountId);
  const one = await resolveTarget(orgId, target);
  return one ? [one] : [];
}

/** The families a person is in (as a parent or a child) and their tutor profile. */
async function accountRecords(
  orgId: string,
  accountId: string,
): Promise<Array<{ kind: TeamTargetKind; id: string }>> {
  // It goes into a filter string below.
  if (!UUID.test(accountId)) return [];
  const supabase = createSupabaseServiceClient();
  const [links, tutors] = await Promise.all([
    supabase
      .from('family_links')
      .select('family_id')
      .eq('org_id', orgId)
      .or(`guardian_account_id.eq.${accountId},child_account_id.eq.${accountId}`)
      .is('deleted_at', null)
      .returns<Array<{ family_id: string }>>(),
    supabase
      .from('profiles')
      .select('id')
      .eq('org_id', orgId)
      .eq('account_id', accountId)
      .eq('kind', 'educator')
      .is('deleted_at', null)
      .returns<Array<{ id: string }>>(),
  ]);
  if (links.error || tutors.error)
    throw new InternalServerErrorException('Could not load the person');
  return [
    ...[...new Set((links.data ?? []).map((row) => row.family_id))].map((id) => ({
      kind: 'family' as const,
      id,
    })),
    ...(tutors.data ?? []).map((row) => ({ kind: 'tutor' as const, id: row.id })),
  ];
}

async function resolveTarget(
  orgId: string,
  target: Exclude<PermissionTarget, { accountId: string }>,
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
  const supabase = createSupabaseServiceClient();
  for (const resolved of await resolveTargets(access.orgId, target)) {
    const { data, error } = await supabase.rpc('has_permission_on_for_user', {
      _org_id: access.orgId,
      _auth_user_id: authUserId,
      _permission: permission,
      _target_kind: resolved.kind,
      _target_id: resolved.id,
    });
    if (error) throw new InternalServerErrorException('Could not check team permissions');
    if (data === true) return true;
  }
  return false;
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

/**
 * The people the person may use `permission` on: everyone (the role), or those in the
 * families and the tutors their teams look after.
 */
export async function accountScope(
  authUserId: string,
  access: OrgAccessVM,
  permission: OrgPermissionKey,
): Promise<PermissionScope> {
  if (access.permissions.includes(permission)) return { all: true };
  const [families, tutors] = await Promise.all([
    permissionScope(authUserId, access, permission, 'family'),
    permissionScope(authUserId, access, permission, 'tutor'),
  ]);
  const familyIds = families.all ? [] : families.ids;
  const tutorIds = tutors.all ? [] : tutors.ids;
  const supabase = createSupabaseServiceClient();
  const [links, profiles] = await Promise.all([
    familyIds.length
      ? supabase
          .from('family_links')
          .select('guardian_account_id, child_account_id')
          .eq('org_id', access.orgId)
          .in('family_id', familyIds)
          .is('deleted_at', null)
          .returns<Array<{ guardian_account_id: string; child_account_id: string }>>()
      : { data: [], error: null },
    tutorIds.length
      ? supabase
          .from('profiles')
          .select('account_id')
          .eq('org_id', access.orgId)
          .in('id', tutorIds)
          .is('deleted_at', null)
          .returns<Array<{ account_id: string | null }>>()
      : { data: [], error: null },
  ]);
  if (links.error || profiles.error)
    throw new InternalServerErrorException('Could not load team scope');
  const ids = new Set<string>();
  (links.data ?? []).forEach((link) => {
    ids.add(link.guardian_account_id);
    ids.add(link.child_account_id);
  });
  (profiles.data ?? []).forEach((row) => row.account_id && ids.add(row.account_id));
  return { all: false, ids: [...ids] };
}

/** Whether a record is in scope. */
export function inScope(scope: PermissionScope, id: string | null | undefined): boolean {
  return scope.all || (!!id && scope.ids.includes(id));
}

/**
 * The support requests of these the person may answer (ADR-037 step 3): from the role, or
 * a team that the category is routed to or that looks after the requester; a category kept
 * to its team only for its members and owners. Asked of the database, whose message rules
 * use the same function.
 */
export async function supportRequestsOpenTo(
  authUserId: string,
  orgId: string,
  requestIds: readonly string[],
): Promise<Set<string>> {
  if (!requestIds.length) return new Set();
  const { data, error } = await createSupabaseServiceClient().rpc(
    'support_requests_open_to_user',
    {
      _org_id: orgId,
      _auth_user_id: authUserId,
      _permission: 'support.answer',
      _request_ids: [...requestIds],
    },
  );
  if (error) throw new InternalServerErrorException('Could not check support access');
  return new Set(((data as string[] | null) ?? []).filter(Boolean));
}

/** Whether the person may answer this one support request. */
export async function mayAnswerSupportRequest(
  authUserId: string,
  orgId: string,
  requestId: string,
): Promise<boolean> {
  return (await supportRequestsOpenTo(authUserId, orgId, [requestId])).has(requestId);
}

/**
 * Whether the person could answer this request once it is in `category`: the same rule, for
 * the topic it is about to have, so an owner picked in a move can open what they are given.
 */
export async function mayAnswerSupportRequestIn(
  authUserId: string,
  orgId: string,
  requestId: string,
  category: string,
): Promise<boolean> {
  const { data, error } = await createSupabaseServiceClient().rpc(
    'support_request_permission_in_category_for_user',
    {
      _org_id: orgId,
      _auth_user_id: authUserId,
      _permission: 'support.answer',
      _request_id: requestId,
      _category: category,
    },
  );
  if (error) throw new InternalServerErrorException('Could not check support access');
  return data === true;
}
