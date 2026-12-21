import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { getActiveParticipantProfiles } from '@iconicedu/web/lib/admin/participants';
import { getRequestOrgBySlug } from '@iconicedu/web/lib/org/request-org.server';
import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { enableCommunityChannels } from '@iconicedu/web/flags';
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
  const org = await getRequestOrgBySlug(orgSlug);
  if (!org) notFound();
  const [actions, participantOptions, { profileResponse }] = await Promise.all([
    getAdminActions(org.id),
    getActiveParticipantProfiles(org.id),
    getDashboardAccountContext(orgSlug).then(({ supabase, account }) =>
      getDashboardProfileContext(supabase, account.id),
    ),
  ]);
  // People who may only look at channels go back to the list.
  if (!actions.channels.create) redirect(listHref);

  const communityEnabled = await enableCommunityChannels.run({
    identify: { profileId: profileResponse.data?.id },
  });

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
        participantOptions={participantOptions}
        communityEnabled={communityEnabled}
      />
    </AdminPageShell>
  );
}
