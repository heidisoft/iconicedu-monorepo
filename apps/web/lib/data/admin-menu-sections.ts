import type { AdminMenuSectionVM } from '@iconicedu/shared-types';

import {
  adminPermissionCheck,
  type AdminPermissionCheck,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The sidebar's Administration entries: one link per admin area. Each area's pages
 * are listed in its side menu on the page (`AdminAreaMenu`).
 */
export function buildAdminMenuSections(
  basePath: string,
  options: {
    includeReports?: boolean;
    includeAssessments?: boolean;
    /** Staff billing operations (review, refunds, exceptions); needs tutoring booking on. */
    includeBillingOperations?: boolean;
    /** Payment settings live under Settings when payments are on. */
    includePaymentSettings?: boolean;
    /** The caller's permissions; areas they lack are left out. Omit to show every area. */
    can?: AdminPermissionCheck;
  } = {},
): AdminMenuSectionVM[] {
  const admin = `${basePath}/admin`;
  const can = options.can ?? adminPermissionCheck(null);
  // Settings opens on the first of its pages the caller may use.
  const settingsUrl = can('settings.manage')
    ? `${admin}/settings/general`
    : can('roles.manage')
      ? `${admin}/settings/roles`
      : options.includePaymentSettings && can('billing.manage')
        ? `${admin}/settings/payments`
        : null;
  const sections: AdminMenuSectionVM[] = [
    ...(can('users.manage')
      ? [{ title: 'Users', iconKey: 'users' as const, url: `${admin}/users` }]
      : []),
    ...(options.includeAssessments && can('assessments.manage')
      ? [
          {
            title: 'Assessments',
            iconKey: 'assessments' as const,
            url: `${admin}/assessments`,
          },
        ]
      : []),
    ...(can('classrooms.manage')
      ? [
          {
            title: 'Classrooms',
            iconKey: 'learning_spaces' as const,
            url: `${admin}/classrooms`,
            activePaths: [`${admin}/attendance`],
          },
        ]
      : []),
    ...(can('channels.manage')
      ? [{ title: 'Channels', iconKey: 'channels' as const, url: `${admin}/channels` }]
      : []),
    ...(can('activity.view')
      ? [{ title: 'Activity', iconKey: 'activity' as const, url: `${admin}/activity` }]
      : []),
    ...(options.includeBillingOperations && can('billing.manage')
      ? [
          {
            title: 'Billing operations',
            iconKey: 'billing' as const,
            url: `${admin}/billing`,
          },
        ]
      : []),
    ...(settingsUrl
      ? [
          {
            title: 'Settings',
            iconKey: 'system' as const,
            url: settingsUrl,
            activePaths: [`${admin}/settings`, `${admin}/tools`],
          },
        ]
      : []),
  ];

  return options.includeReports === false
    ? sections.filter((section) => section.title !== 'Reports')
    : sections;
}
