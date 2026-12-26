import { renderUsersViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-view-page';

export default async function PendingUsersPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderUsersViewPage((await params).orgSlug, 'pending');
}
