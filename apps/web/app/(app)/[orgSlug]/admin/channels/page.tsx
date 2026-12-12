import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { ChannelsDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-dashboard';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { resolveChannelView } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';

export const metadata: Metadata = {
  title: 'Admin · Channels',
  description: 'Review and manage all channels across the organization.',
};

export default async function AdminChannelsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const view = resolveChannelView((await searchParams).view);
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);

  if (!org) {
    notFound();
  }

  return (
    <AdminPageShell
      title="Channels"
      menu={<AdminAreaMenu area="channels" activeId={view} />}
    >
      <ChannelsDashboard
        key={view}
        orgSlug={orgSlug}
        orgId={org.id}
        view={view}
        actions={(await getAdminActions(org.id)).channels}
      />
    </AdminPageShell>
  );
}
