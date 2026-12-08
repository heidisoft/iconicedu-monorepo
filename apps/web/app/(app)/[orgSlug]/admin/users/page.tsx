import type { Metadata } from 'next';
import { getDashboardAccountContext } from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { UsersTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table';
import { USERS_PAGE_SIZE } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table.utils';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import {
  getAdminUserRowsPaginated,
  type AdminUserRowsPage,
} from '@iconicedu/web/lib/admin/users';

export const metadata: Metadata = {
  title: 'Admin · Users',
};

/**
 * Loads the default first page on the server so rows arrive with the HTML instead
 * of after hydration. Any failure falls back to the table's client-side fetch.
 */
async function getInitialUsersPage(orgSlug: string): Promise<AdminUserRowsPage | null> {
  try {
    const { account } = await getDashboardAccountContext(orgSlug);
    const authContext = await requireAdminOrgContext(account.org_id);
    if (!authContext.ok) return null;
    return await getAdminUserRowsPaginated(authContext, {
      page: 1,
      pageSize: USERS_PAGE_SIZE,
      sortBy: 'recently_active',
    });
  } catch {
    return null;
  }
}

export default async function AdminUsersPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const initialPage = await getInitialUsersPage(orgSlug);

  return (
    <AdminPageShell title="Users">
      <UsersTable orgSlug={orgSlug} initialPage={initialPage} />
    </AdminPageShell>
  );
}
