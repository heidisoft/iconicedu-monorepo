import 'server-only';

import { notFound } from 'next/navigation';

import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

/** The org behind a Teams page (ADR-036), or a 404 when there is none. */
export async function requireTeamsPageOrg(orgSlug: string): Promise<{ id: string }> {
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  return { id: org.id };
}
