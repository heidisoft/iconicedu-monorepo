import { renderClassroomsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classrooms-view-page';

export default async function ArchivedClassroomsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderClassroomsViewPage((await params).orgSlug, 'archived');
}
