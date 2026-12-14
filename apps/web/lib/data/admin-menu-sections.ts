import type { AdminMenuSectionVM } from '@iconicedu/shared-types';

import {
  adminPermissionCheck,
  MEMBER_POLICY_PATHS,
  SYSTEM_LANDING_ORDER,
  type AdminPermissionCheck,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The sidebar's Administration entries: one link per admin area. Each area's pages
 * are listed in its side menu on the page (`AdminAreaMenu`). Settings is not here: it
 * opens from the menu under the logo (`useWorkspaceNavigation`).
 */
export function buildAdminMenuSections(
  basePath: string,
  options: {
    includeReports?: boolean;
    includeAssessments?: boolean;
    /** Staff billing operations (review, refunds, exceptions); needs tutoring booking on. */
    includeBillingOperations?: boolean;
    /** Sign-up rules and the organization audit log. */
    includeMemberPolicies?: boolean;
    /** The caller's permissions; areas they lack are left out. Omit to show every area. */
    can?: AdminPermissionCheck;
  } = {},
): AdminMenuSectionVM[] {
  const admin = `${basePath}/admin`;
  const can = options.can ?? adminPermissionCheck(null);
  // System opens on the first of its pages the caller may use.
  const systemPage = SYSTEM_LANDING_ORDER.find(
    ({ path, permission }) =>
      can(permission) &&
      (!MEMBER_POLICY_PATHS.has(path) || options.includeMemberPolicies),
  );
  const sections: AdminMenuSectionVM[] = [
    ...(can('users.view')
      ? [{ title: 'Users', iconKey: 'users' as const, url: `${admin}/users` }]
      : []),
    ...(options.includeAssessments && can('assessments.view')
      ? [
          {
            title: 'Assessments',
            iconKey: 'assessments' as const,
            url: `${admin}/assessments`,
          },
        ]
      : []),
    ...(can('classrooms.view')
      ? [
          {
            title: 'Classrooms',
            iconKey: 'learning_spaces' as const,
            url: `${admin}/classrooms`,
            activePaths: [`${admin}/attendance`],
          },
        ]
      : []),
    ...(can('channels.view')
      ? [{ title: 'Channels', iconKey: 'channels' as const, url: `${admin}/channels` }]
      : []),
    ...(options.includeBillingOperations && can('billing.view')
      ? [
          {
            title: 'Billing',
            iconKey: 'billing' as const,
            url: `${admin}/billing`,
          },
        ]
      : []),
    ...(systemPage
      ? [
          {
            title: 'System',
            iconKey: 'system' as const,
            url: `${admin}/${systemPage.path}`,
            activePaths: SYSTEM_LANDING_ORDER.map(({ path }) => `${admin}/${path}`),
          },
        ]
      : []),
  ];

  return options.includeReports === false
    ? sections.filter((section) => section.title !== 'Reports')
    : sections;
}
