import type { Metadata } from 'next';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { PermissionFieldset } from '@iconicedu/web/components/admin/permission-fieldset';
import { notFound } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createAssessmentApiClient } from '@iconicedu/web/lib/assessments/api';
import { Badge } from '@iconicedu/ui-web';
import { Pencil } from 'lucide-react';
import { ItemEditor } from '@iconicedu/web/components/assessments/item-editor';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';

export const metadata: Metadata = { title: 'Admin · Edit Question' };

export default async function EditItemPage({
  params,
}: {
  params: Promise<{ orgSlug: string; itemId: string }>;
}) {
  const { orgSlug, itemId } = await params;
  const { supabase } = await getDashboardAccountContext(orgSlug);
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();
  const actions = (await getAdminActions(org.id)).assessments;

  const api = createAssessmentApiClient(supabase);
  const item = await api.getItem(itemId, org.id).catch(() => null);
  if (!item) notFound();

  return (
    <AdminPageShell title="Edit Question" menu={<AdminAreaMenu area="assessments" />}>
      <AdminPageHeading
        back={{ href: `/${orgSlug}/admin/assessments/items`, label: 'Item Bank' }}
        title={item.title}
        badges={
          <Badge variant="secondary" className="gap-1 shrink-0">
            <Pencil className="h-3 w-3" /> Editing
          </Badge>
        }
        description={[
          item.skillName,
          item.domainName,
          item.grade ? `Grade ${item.grade}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      />

      <PermissionFieldset
        allowed={actions.author}
        reason="Your role can view questions but not change them."
      >
        <ItemEditor orgId={org.id} orgSlug={orgSlug} item={item} />
      </PermissionFieldset>
    </AdminPageShell>
  );
}
