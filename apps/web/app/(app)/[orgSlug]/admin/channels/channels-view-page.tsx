import { notFound } from 'next/navigation';

import {
  CHANNEL_VIEWS,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import { ChannelsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-dashboard';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export async function renderChannelsViewPage(orgSlug: string, view: ChannelViewId) {
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  return (
    <AdminPageShell
      title={CHANNEL_VIEWS[view].title}
      menu={<AdminAreaMenu area="channels" activeId={view} />}
    >
      <ChannelsDashboard
        orgSlug={orgSlug}
        orgId={org.id}
        view={view}
        actions={(await getAdminActions(org.id)).channels}
      />
    </AdminPageShell>
  );
}
