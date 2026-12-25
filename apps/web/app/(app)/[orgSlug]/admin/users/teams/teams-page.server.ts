import 'server-only';

import { notFound } from 'next/navigation';

import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

/**
 * The org behind a Teams page, or a 404 when there is none or staff teams (ADR-036,
 * part of enable-dedicated-staff) are off for the reader.
 */
export async function requireTeamsPageOrg(orgSlug: string): Promise<{ id: string }> {
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
  const enabled = await enableDedicatedStaff.run({
    identify: { profileId: profileResponse.data?.id },
  });
  if (!enabled) notFound();
  return { id: org.id };
}
