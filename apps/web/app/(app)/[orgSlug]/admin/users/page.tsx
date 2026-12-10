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
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import {
  USER_VIEWS,
  resolveUserView,
  type UserViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';

export const metadata: Metadata = {
  title: 'Admin · Users',
};

/**
 * Loads the default first page on the server so rows arrive with the HTML instead
 * of after hydration. Any failure falls back to the table's client-side fetch.
 */
async function getInitialUsersPage(
  orgSlug: string,
  view: UserViewId,
): Promise<AdminUserRowsPage | null> {
  try {
    const { account } = await getDashboardAccountContext(orgSlug);
    const authContext = await requireAdminOrgContext(account.org_id);
    if (!authContext.ok) return null;
    return await getAdminUserRowsPaginated(authContext, {
      page: 1,
      pageSize: USERS_PAGE_SIZE,
      sortBy: 'recently_active',
      role: USER_VIEWS[view].role,
      status: USER_VIEWS[view].status,
    });
  } catch {
    return null;
  }
}

export default async function AdminUsersPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams?: Promise<{ view?: string | string[] }>;
}) {
  const { orgSlug } = await params;
  const view = resolveUserView((await searchParams)?.view);
  const initialPage = await getInitialUsersPage(orgSlug, view);

  return (
    <AdminPageShell
      title={USER_VIEWS[view].title}
      menu={<AdminAreaMenu area="users" activeId={view} />}
    >
      <UsersTable key={view} orgSlug={orgSlug} initialPage={initialPage} view={view} />
    </AdminPageShell>
  );
}
