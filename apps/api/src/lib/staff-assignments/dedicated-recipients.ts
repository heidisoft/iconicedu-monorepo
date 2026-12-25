import { Logger } from '@nestjs/common';
import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const logger = new Logger('DedicatedRecipients');

type AssignedRow = { staff_profile_id: string; family_id: string | null };

/** The families these people belong to: a parent's own, and every family of a student. */
export async function familyIdsOfProfiles(
  supabase: SupabaseServiceClient,
  orgId: string,
  profileIds: readonly string[],
): Promise<string[]> {
  if (!profileIds.length) return [];
  const { data, error } = await supabase.rpc('profile_family_ids', {
    _org_id: orgId,
    _profile_ids: profileIds,
  });
  if (error) throw new Error(error.message);
  return (data as string[] | null) ?? [];
}

/** Assigned people who are active, and whose role allows the work now. */
async function ableStaff(
  supabase: SupabaseServiceClient,
  orgId: string,
  target: { learningSpaceId: string | null; familyIds: string[] },
  permission: OrgPermissionKey,
): Promise<AssignedRow[]> {
  const assigned = await supabase.rpc('dedicated_staff', {
    _org_id: orgId,
    _learning_space_id: target.learningSpaceId,
    _family_ids: target.familyIds,
  });
  if (assigned.error) throw new Error(assigned.error.message);
  const rows = (assigned.data as AssignedRow[] | null) ?? [];
  if (!rows.length) return [];
  const able = await ableProfiles(
    supabase,
    orgId,
    rows.map((row) => row.staff_profile_id),
    permission,
    target.learningSpaceId,
  );
  return rows.filter((row) => able.has(row.staff_profile_id));
}

/**
 * Of these profiles, the ones whose role allows the work now, or (ADR-037) a team that
 * looks after the classroom, when the work is about one.
 */
async function ableProfiles(
  supabase: SupabaseServiceClient,
  orgId: string,
  profileIds: readonly string[],
  permission: OrgPermissionKey,
  classroomId: string | null = null,
): Promise<Set<string>> {
  const profiles = await supabase
    .from('profiles')
    .select('id, account_id')
    .eq('org_id', orgId)
    .in('id', [...new Set(profileIds)])
    .returns<Array<{ id: string; account_id: string }>>();
  if (profiles.error) throw new Error(profiles.error.message);
  const able = new Set<string>();
  const unable: Array<{ id: string; account_id: string }> = [];
  await Promise.all(
    (profiles.data ?? []).map(async (profile) => {
      const access = await resolveAccountAccess(supabase, orgId, {
        id: profile.account_id,
      });
      if (access.permissions.includes(permission)) able.add(profile.id);
      else unable.push(profile);
    }),
  );
  if (!classroomId || !unable.length) return able;
  const accounts = await supabase
    .from('accounts')
    .select('id, auth_user_id')
    .eq('org_id', orgId)
    .in(
      'id',
      unable.map((profile) => profile.account_id),
    )
    .returns<Array<{ id: string; auth_user_id: string | null }>>();
  if (accounts.error) throw new Error(accounts.error.message);
  const authUserOf = new Map(
    (accounts.data ?? []).map((account) => [account.id, account.auth_user_id]),
  );
  await Promise.all(
    unable.map(async (profile) => {
      const authUserId = authUserOf.get(profile.account_id);
      if (!authUserId) return;
      const held = await supabase.rpc('has_permission_on_for_user', {
        _org_id: orgId,
        _auth_user_id: authUserId,
        _permission: permission,
        _target_kind: 'classroom',
        _target_id: classroomId,
      });
      if (held.error) throw new Error(held.error.message);
      if (held.data === true) able.add(profile.id);
    }),
  );
  return able;
}

/**
 * The members of a tutor's home teams who can do this work (ADR-036 §10). Empty, as above,
 * means the caller tells everyone, also when the lookup fails.
 */
export async function resolveTutorHomeRecipients(input: {
  supabase: SupabaseServiceClient;
  orgId: string;
  tutorProfileId: string;
  permission: OrgPermissionKey;
}): Promise<string[]> {
  try {
    const { data, error } = await input.supabase.rpc('tutor_home_staff', {
      _org_id: input.orgId,
      _tutor_profile_id: input.tutorProfileId,
    });
    if (error) throw new Error(error.message);
    const ids = ((data as Array<{ staff_profile_id: string }> | null) ?? []).map(
      (row) => row.staff_profile_id,
    );
    if (!ids.length) return [];
    const able = await ableProfiles(input.supabase, input.orgId, ids, input.permission);
    return ids.filter((id) => able.has(id));
  } catch (error) {
    logger.warn(
      `Could not find the tutor's home team, so everyone is told: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
    );
    return [];
  }
}

/**
 * The dedicated staff who should hear about something (ADR-029 §4 and §5): the classroom's,
 * or the families' when the classroom has nobody able to act.
 *
 * Empty means the caller tells everyone it would tell without assignments. That includes
 * when any one of several families has nobody able, so its part is never left with another
 * family's staff, and when the lookup fails, so a fault here never loses a notice.
 */
export async function resolveDedicatedRecipients(input: {
  supabase: SupabaseServiceClient;
  orgId: string;
  permission: OrgPermissionKey;
  learningSpaceId?: string | null;
  /** Asked only when the classroom's staff don't settle it. */
  families: () => Promise<string[]>;
}): Promise<string[]> {
  const { supabase, orgId, permission } = input;
  const idsOf = (rows: AssignedRow[]) => [
    ...new Set(rows.map((row) => row.staff_profile_id)),
  ];
  try {
    if (input.learningSpaceId) {
      const classroom = await ableStaff(
        supabase,
        orgId,
        { learningSpaceId: input.learningSpaceId, familyIds: [] },
        permission,
      );
      if (classroom.length) return idsOf(classroom);
    }
    const familyIds = await input.families();
    if (!familyIds.length) return [];
    const staff = await ableStaff(
      supabase,
      orgId,
      { learningSpaceId: null, familyIds },
      permission,
    );
    const covered = new Set(staff.map((row) => row.family_id));
    return familyIds.every((id) => covered.has(id)) ? idsOf(staff) : [];
  } catch (error) {
    logger.warn(
      `Could not find dedicated staff, so everyone is told: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
    );
    return [];
  }
}
