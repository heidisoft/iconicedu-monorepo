import { notFound } from 'next/navigation';

import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { FamiliesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-dashboard';
import {
  FAMILY_VIEWS,
  type FamilyViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-views';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';

export async function renderFamiliesViewPage(orgSlug: string, view: FamilyViewId) {
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  return (
    <AdminPageShell
      title={FAMILY_VIEWS[view].title}
      menu={
        <AdminAreaMenu
          area="users"
          activeId={view === 'all' ? 'families' : `families-${view}`}
        />
      }
    >
      <FamiliesDashboard
        // Each view starts from its own saved filters and rows.
        key={view}
        orgSlug={orgSlug}
        view={view}
        staffOrgId={org.id}
      />
    </AdminPageShell>
  );
}
