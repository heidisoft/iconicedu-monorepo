import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

const MANAGER_ROLES = ['owner', 'admin', 'staff'] as const;

type AccountRow = {
  id: string;
  org_id: string;
  primary_role: string | null;
  active_profile_id: string | null;
};

export type AssessmentActor = {
  accountId: string;
  orgId: string;
  profileId: string | null;
  role: string | null;
};

function requireOrgId(orgId: string | undefined | null): string {
  if (!orgId) {
    throw new BadRequestException('Missing organization id');
  }
  return orgId;
}

/**
 * The caller's account in `orgId`. Callers pass the *verified* auth user id
 * (`req.user.id`); accounts carry their own primary key, so they are matched on
 * `auth_user_id`, never on `id`.
 */
async function findCallerAccount(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  authUserId: string,
  orgId: string,
): Promise<AccountRow | null> {
  if (!authUserId) return null;
  const { data, error } = await supabase
    .from('accounts')
    .select('id, org_id, primary_role, active_profile_id')
    .eq('auth_user_id', authUserId)
    .eq('org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle<AccountRow>();
  if (error) throw new BadRequestException(error.message);
  return data ?? null;
}

/** The assessment permissions: view, plus one per kind of change. */
export type AssessmentPermission = Extract<OrgPermissionKey, `assessments.${string}`>;

const ASSESSMENT_PERMISSION_DENIED: Record<AssessmentPermission, string> = {
  'assessments.view': 'Viewing assessments requires the View assessments permission',
  'assessments.author':
    'Changing tests, items or the curriculum requires the Write assessments permission',
  'assessments.assign': 'Sending assessments requires the Send assessments permission',
  'assessments.grade': 'Grading requires the Grade assessments permission',
};

/**
 * The caller's highest admin role when they hold `permission`
 * (`accounts.primary_role` counts as a role), else null.
 */
async function findManagerRole(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  account: AccountRow,
  orgId: string,
  permission: AssessmentPermission,
): Promise<string | null> {
  const access = await resolveAccountAccess(supabase, orgId, account, {
    includePrimaryRole: true,
  });
  if (!access.permissions.includes(permission)) return null;
  return MANAGER_ROLES.find((role) => access.roles.includes(role)) ?? null;
}

export async function requireAssessmentOrgManager(
  authUserId: string,
  orgIdInput: string | undefined | null,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  const orgId = requireOrgId(orgIdInput);
  const supabase = createSupabaseServiceClient();

  const account = await findCallerAccount(supabase, authUserId, orgId);
  if (!account)
    throw new ForbiddenException('You do not have access to this organization');

  const role = await findManagerRole(supabase, account, orgId, permission);
  if (!role) {
    throw new ForbiddenException(ASSESSMENT_PERMISSION_DENIED[permission]);
  }

  return {
    accountId: account.id,
    orgId,
    profileId: account.active_profile_id,
    role,
  };
}

async function resolveOrgIdFromTable(
  table: string,
  id: string,
  notFoundMessage: string,
): Promise<string> {
  if (!id) throw new BadRequestException('Missing resource id');
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from(table)
    .select('org_id')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle<{ org_id: string | null }>();

  if (error) throw new BadRequestException(error.message);
  if (!data?.org_id) throw new NotFoundException(notFoundMessage);
  return data.org_id;
}

async function resolveTestOrgId(testId: string): Promise<string> {
  return resolveOrgIdFromTable('assessment_tests', testId, 'Test not found');
}

export async function requireAssessmentTestManager(
  authUserId: string,
  testId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  const orgId = await resolveTestOrgId(testId);
  return requireAssessmentOrgManager(authUserId, orgId, permission);
}

export async function requireAssessmentSectionManager(
  authUserId: string,
  sectionId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  if (!sectionId) throw new BadRequestException('Missing section id');
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('assessment_test_sections')
    .select('test_id')
    .eq('id', sectionId)
    .maybeSingle<{ test_id: string | null }>();

  if (error) throw new BadRequestException(error.message);
  if (!data?.test_id) throw new NotFoundException('Test section not found');

  const orgId = await resolveTestOrgId(data.test_id);
  return requireAssessmentOrgManager(authUserId, orgId, permission);
}

export async function requireAssessmentSkillPoolManager(
  authUserId: string,
  poolId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  if (!poolId) throw new BadRequestException('Missing skill pool id');
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('assessment_test_skill_pools')
    .select('test_id')
    .eq('id', poolId)
    .maybeSingle<{ test_id: string | null }>();

  if (error) throw new BadRequestException(error.message);
  if (!data?.test_id) throw new NotFoundException('Skill pool not found');

  const orgId = await resolveTestOrgId(data.test_id);
  return requireAssessmentOrgManager(authUserId, orgId, permission);
}

/** Skills have no soft delete, so they are resolved directly (not via resolveOrgIdFromTable). */
export async function requireAssessmentSkillManager(
  authUserId: string,
  skillId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  if (!skillId) throw new BadRequestException('Missing skill id');
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('assessment_skills')
    .select('org_id')
    .eq('id', skillId)
    .maybeSingle<{ org_id: string | null }>();

  if (error) throw new BadRequestException(error.message);
  if (!data?.org_id) throw new NotFoundException('Skill not found');
  return requireAssessmentOrgManager(authUserId, data.org_id, permission);
}

export async function requireAssessmentDeliveryManager(
  authUserId: string,
  deliveryId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  const orgId = await resolveOrgIdFromTable(
    'assessment_deliveries',
    deliveryId,
    'Delivery not found',
  );
  return requireAssessmentOrgManager(authUserId, orgId, permission);
}

export async function resolveAssessmentActorProfile(
  authUserId: string,
  orgIdInput: string | undefined | null,
): Promise<AssessmentActor> {
  const orgId = requireOrgId(orgIdInput);
  const supabase = createSupabaseServiceClient();

  const account = await findCallerAccount(supabase, authUserId, orgId);
  if (!account) throw new ForbiddenException('You do not have access to this delivery');
  const accountId = account.id;

  if (account.active_profile_id) {
    const { data: activeProfile, error: activeProfileError } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', account.active_profile_id)
      .eq('account_id', accountId)
      .eq('org_id', orgId)
      .maybeSingle<{ id: string }>();

    if (activeProfileError) throw new BadRequestException(activeProfileError.message);
    if (activeProfile) {
      return {
        accountId,
        orgId,
        profileId: activeProfile.id,
        role: account.primary_role,
      };
    }
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id')
    .eq('account_id', accountId)
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();

  if (profileError) throw new BadRequestException(profileError.message);
  if (!profile) throw new NotFoundException('Profile not found for this organization');

  return {
    accountId,
    orgId,
    profileId: profile.id,
    role: account.primary_role,
  };
}

type SessionAccessRow = {
  id: string;
  profile_id: string | null;
  assessment_deliveries: { org_id: string | null } | { org_id: string | null }[] | null;
};

export type AssessmentSessionAccess = {
  sessionId: string;
  orgId: string;
  /** True for sessions started from a public link without a profile. */
  anonymous: boolean;
};

async function loadSessionForAccess(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  sessionId: string,
): Promise<{ profileId: string | null; orgId: string }> {
  if (!sessionId) throw new BadRequestException('Missing session id');
  const { data, error } = await supabase
    .from('assessment_sessions')
    .select('id, profile_id, assessment_deliveries!inner(org_id)')
    .eq('id', sessionId)
    .maybeSingle<SessionAccessRow>();
  if (error) throw new BadRequestException(error.message);
  const delivery = Array.isArray(data?.assessment_deliveries)
    ? data?.assessment_deliveries[0]
    : data?.assessment_deliveries;
  if (!data || !delivery?.org_id) throw new NotFoundException('Session not found');
  return { profileId: data.profile_id, orgId: delivery.org_id };
}

/**
 * Who may read or act on an assessment session (and its results):
 * - a session tied to a profile: that profile's account, a guardian linked to
 *   it, or an assessment manager of the delivery's org — always with a
 *   verified caller;
 * - an anonymous public-link session: whoever holds the session id (unchanged;
 *   binding these to a per-session secret is a separate follow-up).
 */
export async function requireAssessmentSessionAccess(
  authUserId: string | null | undefined,
  sessionId: string,
): Promise<AssessmentSessionAccess> {
  const supabase = createSupabaseServiceClient();
  const session = await loadSessionForAccess(supabase, sessionId);
  if (!session.profileId) {
    return { sessionId, orgId: session.orgId, anonymous: true };
  }

  const denied = () => new ForbiddenException('You do not have access to this session');
  if (!authUserId) throw denied();

  const account = await findCallerAccount(supabase, authUserId, session.orgId);
  if (!account) throw denied();

  const { data: learner, error: learnerError } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('id', session.profileId)
    .eq('org_id', session.orgId)
    .maybeSingle<{ account_id: string | null }>();
  if (learnerError) throw new BadRequestException(learnerError.message);

  const learnerAccountId = learner?.account_id ?? null;
  if (learnerAccountId && learnerAccountId === account.id) {
    return { sessionId, orgId: session.orgId, anonymous: false };
  }

  if (learnerAccountId) {
    const { data: link, error: linkError } = await supabase
      .from('family_links')
      .select('id')
      .eq('org_id', session.orgId)
      .eq('guardian_account_id', account.id)
      .eq('child_account_id', learnerAccountId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (linkError) throw new BadRequestException(linkError.message);
    if (link) return { sessionId, orgId: session.orgId, anonymous: false };
  }

  if (await findManagerRole(supabase, account, session.orgId, 'assessments.view')) {
    return { sessionId, orgId: session.orgId, anonymous: false };
  }

  throw denied();
}

/** Grading and other staff-only actions on a session. */
export async function requireAssessmentSessionManager(
  authUserId: string,
  sessionId: string,
  permission: AssessmentPermission,
): Promise<AssessmentActor> {
  const supabase = createSupabaseServiceClient();
  const session = await loadSessionForAccess(supabase, sessionId);
  return requireAssessmentOrgManager(authUserId, session.orgId, permission);
}
