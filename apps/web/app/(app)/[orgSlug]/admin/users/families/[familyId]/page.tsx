import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { FamilyPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/[familyId]/family-page';
import {
  familyListHref,
  resolveFamilyView,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-views';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { adminFamiliesApi } from '@iconicedu/web/lib/api/admin-families';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

export const metadata: Metadata = { title: 'Admin · Family' };

/**
 * A family's own page (ADR-040 §1): its people, invites, lead and team, billing and
 * history, with the same actions as its row in the list. The API decides who may open
 * it: a family a team member's teams don't look after is not found.
 */
export default async function AdminFamilyPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; familyId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug, familyId } = await params;
  const from = resolveFamilyView((await searchParams).from);
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const family = await adminFamiliesApi
    .get(createApiClient(supabase), org.id, familyId)
    .catch((failure: unknown) => {
      if (
        failure instanceof ApiHttpError &&
        (failure.status === 404 || failure.status === 403 || failure.status === 400)
      )
        return null;
      throw failure;
    });
  if (!family) notFound();

  return (
    <AdminPageShell
      title="Family"
      menu={
        <AdminAreaMenu
          area="users"
          activeId={from === 'all' ? 'families' : `families-${from}`}
        />
      }
    >
      <FamilyPage
        orgId={org.id}
        orgSlug={orgSlug}
        family={family}
        listHref={familyListHref(orgSlug, from)}
        from={from}
      />
    </AdminPageShell>
  );
}
