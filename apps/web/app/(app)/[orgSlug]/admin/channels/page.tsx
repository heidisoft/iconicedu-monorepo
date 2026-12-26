import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';

import { renderChannelsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-view-page';
import {
  channelListHref,
  resolveChannelView,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';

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
  if (view !== 'all') permanentRedirect(channelListHref(orgSlug, view));
  return renderChannelsViewPage(orgSlug, 'all');
}
