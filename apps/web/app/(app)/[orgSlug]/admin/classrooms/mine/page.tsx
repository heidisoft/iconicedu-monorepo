import { renderClassroomsViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classrooms-view-page';

export default async function MyClassroomsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderClassroomsViewPage((await params).orgSlug, 'mine');
}
