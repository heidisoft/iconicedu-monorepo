import { renderChannelsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-view-page';

export default async function AnnouncementsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderChannelsViewPage((await params).orgSlug, 'announcements');
}
