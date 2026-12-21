import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  normalizeOrgMemberPolicies,
  type OrgMemberPolicies,
  type OrgMemberPoliciesVM,
  type OrgMemberPolicySection,
  type OrgPermissionKey,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** The permission that lets someone change each section of the member rules. */
export const MEMBER_POLICY_SECTION_PERMISSIONS: Record<
  OrgMemberPolicySection,
  OrgPermissionKey
> = {
  signup: 'settings.signup',
  messaging: 'settings.messaging',
};

@Injectable()
export class OrgGovernanceService {
  /** The member rules, for anyone who may change at least one section of them. */
  async getPolicies(authUserId: string, orgId: string): Promise<OrgMemberPoliciesVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    const canEdit = {
      signup: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.signup),
      messaging: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.messaging),
    };
    if (!canEdit.signup && !canEdit.messaging) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['settings.signup'].label} or ${ORG_PERMISSION_DETAILS['settings.messaging'].label} permission required`,
      );
    }
    const { updatedAt, ...policies } = await loadOrgMemberPolicies(
      createSupabaseServiceClient(),
      orgId,
    );
    return { orgId, policies, updatedAt, canEdit };
  }

  /** Replaces one section of the member rules, and records the change. */
  async updateSection(
    authUserId: string,
    orgId: string,
    section: OrgMemberPolicySection,
    value: unknown,
  ): Promise<OrgMemberPoliciesVM> {
    const permission = MEMBER_POLICY_SECTION_PERMISSIONS[section];
    if (
      !Object.prototype.hasOwnProperty.call(MEMBER_POLICY_SECTION_PERMISSIONS, section) ||
      !permission
    )
      throw new BadRequestException('Unknown rules section');
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes(permission)) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
      );
    }

    const supabase = createSupabaseServiceClient();
    const loaded = await loadOrgMemberPolicies(supabase, orgId);
    const current: OrgMemberPolicies = {
      signup: loaded.signup,
      messaging: loaded.messaging,
    };
    const next: OrgMemberPolicies = normalizeOrgMemberPolicies({
      ...current,
      // A page from before a rule existed leaves that rule as it is.
      [section]: {
        ...current[section],
        ...(value && typeof value === 'object' ? value : {}),
      },
    });
    const now = new Date().toISOString();
    const { error } = await supabase.from('org_member_policies').upsert(
      {
        org_id: orgId,
        policies: next,
        updated_by: access.accountId,
        updated_at: now,
      },
      { onConflict: 'org_id' },
    );
    if (error) throw new InternalServerErrorException('Could not save the rules');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: access.accountId,
      action: 'member_policies.updated',
      targetType: 'member_policies',
      targetId: section,
      details: { section, before: current[section], after: next[section] },
    });
    return {
      orgId,
      policies: next,
      updatedAt: now,
      canEdit: {
        signup: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.signup),
        messaging: access.permissions.includes(
          MEMBER_POLICY_SECTION_PERMISSIONS.messaging,
        ),
      },
    };
  }
}
