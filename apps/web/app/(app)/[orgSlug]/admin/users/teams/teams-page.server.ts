import 'server-only';

import { notFound } from 'next/navigation';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { enableDedicatedStaff, enableTeamPermissions } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

/**
 * The org behind a Teams page, or a 404 when there is none or staff teams (ADR-036,
 * part of enable-dedicated-staff) are off for the reader. `teamPermissions` is
 * enable-team-permissions (ADR-037): whether teams' kinds and permissions are shown.
 */
export async function requireTeamsPageOrg(
  orgSlug: string,
): Promise<{ id: string; teamPermissions: boolean }> {
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableDedicatedStaff.run({
    identify: { profileId: profileResponse.data?.id },
  });
  if (!enabled) notFound();
  const teamPermissions = await enableTeamPermissions.run({
    identify: { profileId: profileResponse.data?.id },
  });
  return { id: org.id, teamPermissions };
}
