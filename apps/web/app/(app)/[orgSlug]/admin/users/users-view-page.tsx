import {
  getDashboardAccountContext,
  getDashboardProfileContext,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { UsersTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table';
import { USERS_PAGE_SIZE } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table.utils';
import {
  USER_VIEWS,
  type UserViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageShell } from '@iconicedu/web/components/admin/admin-page-layout';
import { enableDedicatedStaff } from '@iconicedu/web/flags';
import {
  ALL_ADMIN_ACTIONS,
  type UserActionPermissions,
} from '@iconicedu/web/lib/admin/admin-permissions';
import { getAdminActions } from '@iconicedu/web/lib/admin/org-access.server';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import {
  getAdminUserRowsPaginated,
  type AdminUserRowsPage,
} from '@iconicedu/web/lib/admin/users';

/** Loads the first page on the server; the client table retries after any failure. */
async function getInitialUsersPage(
  orgSlug: string,
  view: UserViewId,
): Promise<AdminUserRowsPage | null> {
  try {
    const { account } = await getDashboardAccountContext(orgSlug);
    const authContext = await requireAdminOrgContext(account.org_id, {
      permission: 'users.view',
      teams: true,
    });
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

async function getUsersPageActions(orgSlug: string): Promise<UserActionPermissions> {
  try {
    const { account } = await getDashboardAccountContext(orgSlug);
    return (await getAdminActions(account.org_id)).users;
  } catch {
    return ALL_ADMIN_ACTIONS.users;
  }
}

/** Whether tutors get the Teams action (ADR-036 §13); off when anything fails. */
async function getStaffEnabled(orgSlug: string): Promise<boolean> {
  try {
    const { supabase, account } = await getDashboardAccountContext(orgSlug);
    const { profileResponse } = await getDashboardProfileContext(supabase, account.id);
    return await enableDedicatedStaff.run({
      identify: { profileId: profileResponse.data?.id },
    });
  } catch {
    return false;
  }
}

/** The workspace's id, for the actions that call apps/api; null when it fails. */
async function getUsersPageOrgId(orgSlug: string): Promise<string | null> {
  try {
    return (await getDashboardAccountContext(orgSlug)).account.org_id;
  } catch {
    return null;
  }
}

export async function renderUsersViewPage(orgSlug: string, view: UserViewId) {
  const [orgId, initialPage, actions, staffEnabled] = await Promise.all([
    getUsersPageOrgId(orgSlug),
    getInitialUsersPage(orgSlug, view),
    getUsersPageActions(orgSlug),
    view === 'tutors' ? getStaffEnabled(orgSlug) : false,
  ]);

  return (
    <AdminPageShell
      title={USER_VIEWS[view].title}
      menu={<AdminAreaMenu area="users" activeId={view} />}
    >
      <UsersTable
        orgId={orgId}
        orgSlug={orgSlug}
        initialPage={initialPage}
        view={view}
        actions={actions}
        staffEnabled={staffEnabled}
      />
    </AdminPageShell>
  );
}
