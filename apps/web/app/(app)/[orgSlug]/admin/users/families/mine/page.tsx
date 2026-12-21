import { renderFamiliesViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-view-page';

export default async function MyFamiliesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderFamiliesViewPage((await params).orgSlug, 'mine');
}
