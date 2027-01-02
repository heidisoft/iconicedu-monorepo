import { redirect } from 'next/navigation';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { buildChannelsSidebarProjection } from '@iconicedu/web/lib/channels/builders/channel-sidebar.builder';
import { findSupportChannelId } from '@iconicedu/web/lib/channels/support-channel';

/**
 * Contact support, from places such as an announcement channel where people can't post.
 * It opens the organization's support channel, or the home page if there is none.
 */
export default async function Page({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const { supabase, account } = await getDashboardAccountContext(orgSlug);
  const channels = await buildChannelsSidebarProjection(supabase, account.org_id, {
    accountId: account.id,
  });
  const supportId = findSupportChannelId(channels);
  redirect(supportId ? `/${orgSlug}/c/${supportId}` : `/${orgSlug}`);
}
