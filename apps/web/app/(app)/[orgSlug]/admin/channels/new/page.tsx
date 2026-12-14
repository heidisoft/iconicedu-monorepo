import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { ChannelForm } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-form';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  CHANNEL_VIEWS,
  channelCreateDefaults,
  channelListHref,
  resolveChannelView,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';

export const metadata: Metadata = { title: 'Admin · New Channel' };

export default async function NewChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  // The list this page was opened from: highlighted in the menu, and where Back and Save return.
  const listView = resolveChannelView((await searchParams).from);
  const listHref = channelListHref(orgSlug, listView);
  const org = await buildOrgBySlug(await createSupabaseServerClient(), orgSlug);
  if (!org) notFound();
  // People who may only look at channels go back to the list.
  if (!(await getAdminActions(org.id)).channels.create) redirect(listHref);

  return (
    <AdminPageShell
      title="New Channel"
      menu={<AdminAreaMenu area="channels" activeId={listView} />}
    >
      <AdminPageHeading
        back={{ href: listHref, label: CHANNEL_VIEWS[listView].label }}
        title="New Channel"
        description="Configure the basics, participants, and messaging for a new channel."
      />

      <ChannelForm
        orgSlug={orgSlug}
        backHref={listHref}
        createDefaults={channelCreateDefaults(listView)}
        mode="create"
      />
    </AdminPageShell>
  );
}
