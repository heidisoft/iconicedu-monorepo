import { renderUsersViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-view-page';

export default async function StudentsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderUsersViewPage((await params).orgSlug, 'students');
}
