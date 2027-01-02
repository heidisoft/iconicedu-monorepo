import { renderChannelsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-view-page';

export default async function GroupMessagesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderChannelsViewPage((await params).orgSlug, 'group-dms');
}
