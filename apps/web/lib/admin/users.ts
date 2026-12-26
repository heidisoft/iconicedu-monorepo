import type {
  AdminUserDirectoryQuery,
  AdminUserDirectoryResponse,
  AdminUserRowVM,
} from '@iconicedu/shared-types';
import type { AdminOrgContextSuccess } from '@iconicedu/web/lib/admin/require-admin-org-context';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export type AdminUserRow = AdminUserRowVM;
export type AdminUserRowsPage = AdminUserDirectoryResponse;
export type AdminUserListOptions = AdminUserDirectoryQuery;

/**
 * One page of the admin Users directory, from apps/api: everyone for `users.view` from
 * the role, or the people a team looks after (ADR-037 step 3).
 */
export async function getAdminUserRowsPaginated(
  { orgId }: AdminOrgContextSuccess,
  options: AdminUserListOptions,
): Promise<AdminUserRowsPage> {
  if (!orgId) return { rows: [], total: 0, pageCount: 1 };
  const api = createApiClient(await createSupabaseServerClient());
  return api.get<AdminUserRowsPage>(
    `/admin/users/${encodeURIComponent(orgId)}/directory`,
    {
      page: String(options.page),
      pageSize: String(options.pageSize),
      search: options.search ?? '',
      status: options.status ?? 'all',
      role: options.role ?? 'all',
      sortBy: options.sortBy ?? 'recently_active',
    },
    { cache: 'no-store' },
  );
}
