import type { Metadata } from 'next';
import { permanentRedirect } from 'next/navigation';

import { renderUsersViewPage } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-view-page';
import {
  resolveUserView,
  userListHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';

export const metadata: Metadata = {
  title: 'Admin · Users',
};

export default async function AdminUsersPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams?: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const view = resolveUserView((await searchParams)?.view);
  if (view !== 'all') permanentRedirect(userListHref(orgSlug, view));
  return renderUsersViewPage(orgSlug, 'all');
}
