import { MODERATION_PERMISSIONS, type AdminMenuSectionVM } from '@iconicedu/shared-types';

import {
  adminPermissionCheck,
  MEMBER_POLICY_PATHS,
  SETTINGS_LANDING_ORDER,
  SYSTEM_LANDING_ORDER,
  type AdminPermissionCheck,
} from '@iconicedu/web/lib/admin/admin-permissions';

/**
 * The admin areas in the Administration menu under the logo. Each area's pages come
 * from `buildAdminAreaGroups`, which also builds its side menu on the page.
 */
export function buildAdminMenuSections(
  basePath: string,
  options: {
    includeAssessments?: boolean;
    /** Staff billing operations (review, refunds, exceptions); needs tutoring booking on. */
    includeBillingOperations?: boolean;
    /** Payment settings live under Settings when payments are on. */
    includePaymentSettings?: boolean;
    /** Sign-up rules and the organization audit log. */
    includeMemberPolicies?: boolean;
    /** The screen for auditing direct messages. */
    includeConversationAudit?: boolean;
    /** The support queue, for those who answer support. */
    includeSupportQueue?: boolean;
    /** Reported messages, for those who handle them. */
    includeModeration?: boolean;
    /** Community channels: waiting posts, public pages and how it is going. */
    includeCommunity?: boolean;
    /** The caller's permissions; areas they lack are left out. Omit to show every area. */
    can?: AdminPermissionCheck;
  } = {},
): AdminMenuSectionVM[] {
  const admin = `${basePath}/admin`;
  const can = options.can ?? adminPermissionCheck(null);
  // Settings and System open on the first of their pages the caller may use.
  const firstUrl = (pages: typeof SETTINGS_LANDING_ORDER) => {
    const page = pages.find(
      ({ path, permission }) =>
        can(permission) &&
        (path !== 'settings/payments' || options.includePaymentSettings) &&
        (!MEMBER_POLICY_PATHS.has(path) || options.includeMemberPolicies) &&
        (path !== 'settings/conversation-audit' || options.includeConversationAudit),
    );
    return page ? `${admin}/${page.path}` : null;
  };
  const settingsUrl = firstUrl(SETTINGS_LANDING_ORDER);
  const systemUrl = firstUrl(SYSTEM_LANDING_ORDER);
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
    ...(options.includeSupportQueue && can('support.answer')
      ? [{ title: 'Support queue', iconKey: 'support' as const, url: `${admin}/support` }]
      : []),
    ...(options.includeModeration && MODERATION_PERMISSIONS.some((key) => can(key))
      ? [
          {
            title: 'Reported messages',
            iconKey: 'moderation' as const,
            url: `${admin}/moderation`,
          },
        ]
      : []),
    ...(options.includeCommunity && can('community.moderate')
      ? [{ title: 'Community', iconKey: 'community' as const, url: `${admin}/community` }]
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
    ...(can('reports.view')
      ? [{ title: 'Reports', iconKey: 'reports' as const, url: `${admin}/reports` }]
      : []),
    ...(settingsUrl
      ? [
          {
            title: 'Settings',
            iconKey: 'settings' as const,
            url: settingsUrl,
            activePaths: [`${admin}/settings`],
          },
        ]
      : []),
    ...(systemUrl
      ? [
          {
            title: 'System',
            iconKey: 'system' as const,
            url: systemUrl,
            activePaths: SYSTEM_LANDING_ORDER.map(({ path }) => `${admin}/${path}`),
          },
        ]
      : []),
  ];

  return sections;
}
