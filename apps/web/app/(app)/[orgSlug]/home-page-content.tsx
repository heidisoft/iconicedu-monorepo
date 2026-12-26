import React from 'react';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from './_shared/dashboard-auth';
import { buildDashboardHomeInfographicMetrics } from '../../../lib/dashboard/home-infographic-metrics';
import { loadFamilyContacts } from '@iconicedu/web/lib/api/family-contacts.server';
import { MemberHomeContent } from './member-home/member-home-content';
import { StaffHomeContent } from './staff-home/staff-home-content';
import { mayUseOnSomeRecord } from '@iconicedu/web/lib/admin/org-access.server';
import { getUserRoles } from '@iconicedu/web/lib/profile/queries/roles.query';

// An org admin is a role grant (owner/admin/staff), not a profile kind — mirror
// requireAdminOrgContext so admins whose profile kind is educator/guardian still
// get the staff-facing org-wide "Sessions completed" totals.
function isAllowedAdminRole(roleKey: string | null | undefined) {
  return roleKey === 'owner' || roleKey === 'admin' || roleKey === 'staff';
}

export async function HomePageContent({ orgSlug }: { orgSlug: string }) {
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const { currentUserProfile } = await getDashboardProfileContext(supabase, account.id);
  const rolesResponse = await getUserRoles(supabase, account.id, account.org_id);
  const roleKeys = new Set<string | null | undefined>(
    (rolesResponse.data ?? []).map((role) => role.role_key),
  );
  roleKeys.add(account.primary_role);
  const isOrgAdminView = [...roleKeys].some(isAllowedAdminRole);
  const [metrics, contacts] = await Promise.all([
    buildDashboardHomeInfographicMetrics({
      supabase,
      orgId: account.org_id,
      orgSlug,
      currentUserProfile,
      timezone: currentUserProfile?.prefs.timezone ?? null,
      isOrgAdminView,
    }),
    loadFamilyContacts(
      supabase,
      account.org_id,
      currentUserProfile && {
        id: currentUserProfile.ids.id,
        kind: currentUserProfile.kind,
      },
    ),
  ]);

  return metrics.isStaffView ? (
    <StaffHomeContent
      supabase={supabase}
      orgId={account.org_id}
      orgSlug={orgSlug}
      profile={currentUserProfile}
      metrics={metrics}
    />
  ) : (
    <MemberHomeContent
      orgId={account.org_id}
      orgSlug={orgSlug}
      profile={currentUserProfile}
      metrics={metrics}
      contacts={contacts}
      isOrgAdmin={isOrgAdminView}
      canManageSessions={
        isOrgAdminView &&
        (await mayUseOnSomeRecord(account.org_id, 'classrooms.schedule')) === true
      }
    />
  );
}
