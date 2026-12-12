import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

import { Pencil } from 'lucide-react';
import { Badge } from '@iconicedu/ui-web';

import { getChannelDetail } from '@iconicedu/web/lib/admin/channel-detail';
import { ChannelForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-form';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  CHANNEL_VIEWS,
  channelEditorListView,
  channelListHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';

export const metadata: Metadata = {
  title: 'Admin · Edit Channel',
};

export default async function AdminChannelEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; channelId: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug, channelId } = await params;
  const { from } = await searchParams;

  const detail = await getChannelDetail(channelId).catch(() => null);
  if (!detail) notFound();

  // The list this page was opened from (or the channel's type, for a direct link):
  // highlighted in the menu, and where Back and Save return.
  const listView = channelEditorListView(from, detail.basics.kind);
  const listHref = channelListHref(orgSlug, listView);
  // People who may only look at channels go back to the list.
  const org = await buildOrgBySlug(await createSupabaseServerClient(), orgSlug);
  if (!org) notFound();
  if (!(await getAdminActions(org.id)).channels.update) redirect(listHref);

  return (
    <AdminPageShell
      title="Edit Channel"
      menu={<AdminAreaMenu area="channels" activeId={listView} />}
    >
      <AdminPageHeading
        back={{ href: listHref, label: CHANNEL_VIEWS[listView].label }}
        title={detail.basics.topic}
        badges={
          <Badge variant="secondary" className="gap-1 shrink-0">
            <Pencil className="h-3 w-3" /> Editing
          </Badge>
        }
      />

      <ChannelForm
        orgSlug={orgSlug}
        backHref={listHref}
        mode="edit"
        initialData={detail}
        channelId={channelId}
      />
    </AdminPageShell>
  );
}
