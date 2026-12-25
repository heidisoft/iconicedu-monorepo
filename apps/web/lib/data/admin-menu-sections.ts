import type { AdminMenuSectionVM } from '@iconicedu/shared-types';

import {
  adminPermissionCheck,
  MEMBER_POLICY_PATHS,
  SETTINGS_LANDING_ORDER,
  SYSTEM_LANDING_ORDER,
  type AdminPermissionCheck,
} from '@iconicedu/web/lib/admin/admin-permissions';
import {
  CHANNELS_AREA_OTHER_PATHS,
  channelsAreaSafetyPages,
} from '@iconicedu/web/lib/admin/channels-area';

/**
 * The admin areas in the Administration menu under the logo: people and teaching first
 * (Users, Classrooms, Assessments), then Channels, money, reports, and configuration last.
 * Support, reported messages, community and auditing direct messages live inside Channels.
 * Each area's pages come from `buildAdminAreaGroups`, which also builds its side menu.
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
    /** The screen for auditing direct messages (in Channels). */
    includeConversationAudit?: boolean;
    /** The support queue, for those who answer support (in Channels). */
    includeSupportQueue?: boolean;
    /** Reported messages, for those who handle them (in Channels). */
    includeModeration?: boolean;
    /** Community channels: waiting posts, public pages and how it is going (in Channels). */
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
        (!MEMBER_POLICY_PATHS.has(path) || options.includeMemberPolicies),
    );
    return page ? `${admin}/${page.path}` : null;
  };
  const settingsUrl = firstUrl(SETTINGS_LANDING_ORDER);
  const systemUrl = firstUrl(SYSTEM_LANDING_ORDER);
  // Channels opens on the channel lists, or on the first safety page for someone who may
  // only answer support, handle reports, moderate community channels or audit.
  const channelsUrl = can('channels.view')
    ? `${admin}/channels`
    : (() => {
        const [first] = channelsAreaSafetyPages(can, {
          supportQueue: options.includeSupportQueue,
          moderation: options.includeModeration,
          community: options.includeCommunity,
          conversationAudit: options.includeConversationAudit,
        });
        return first ? `${admin}/${first.path}` : null;
      })();
  const sections: AdminMenuSectionVM[] = [
    ...(can('users.view')
      ? [{ title: 'Users', iconKey: 'users' as const, url: `${admin}/users` }]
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
    ...(options.includeAssessments && can('assessments.view')
      ? [
          {
            title: 'Assessments',
            iconKey: 'assessments' as const,
            url: `${admin}/assessments`,
          },
        ]
      : []),
    ...(channelsUrl
      ? [
          {
            title: 'Channels',
            iconKey: 'channels' as const,
            url: channelsUrl,
            activePaths: [
              `${admin}/channels`,
              ...CHANNELS_AREA_OTHER_PATHS.map((path) => `${admin}/${path}`),
            ],
          },
        ]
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
