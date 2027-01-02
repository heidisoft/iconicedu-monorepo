import type { Metadata } from 'next';

import { renderFamiliesViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/families-view-page';

export const metadata: Metadata = {
  title: 'Admin · Families',
  description: 'Browse families, links, and pending invites.',
};

export default async function AdminFamiliesPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return renderFamiliesViewPage((await params).orgSlug, 'all');
}
