'use client';

import { createContext, useContext, type ReactNode } from 'react';
import {
  AlarmClock,
  BellRing,
  BookOpen,
  CalendarCheck,
  CircleCheck,
  ClipboardList,
  CreditCard,
  Eye,
  History,
  ScrollText,
  LayoutDashboard,
  Library,
  LifeBuoy,
  ListTree,
  MessageSquare,
  MessagesSquare,
  Puzzle,
  Rss,
  School,
  SlidersHorizontal,
  Send,
  Settings,
  ShieldCheck,
  UserCog,
  Sparkles,
  UserPlus,
  UsersRound,
  Wrench,
  Signpost,
} from 'lucide-react';
import type { OrgAddOnKey, OrgPermissionKey } from '@iconicedu/shared-types';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import {
  channelsAreaSafetyPages,
  type ChannelsAreaPageId,
} from '@iconicedu/web/lib/admin/channels-area';
import { billingOperationGroups } from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/billing-sections';
import {
  CLASSROOM_LIST_VIEW_IDS,
  CLASSROOM_STAFF_VIEW_IDS,
  CLASSROOM_STATUS_VIEW_IDS,
  CLASSROOM_VIEWS,
  type ClassroomViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import {
  CHANNEL_LIST_VIEW_IDS,
  CHANNEL_PURPOSE_VIEW_IDS,
  CHANNEL_STATUS_VIEW_IDS,
  CHANNEL_TYPE_VIEW_IDS,
  CHANNEL_VIEWS,
  type ChannelViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import {
  FAMILY_VIEWS,
  type FamilyViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/families/family-views';
import {
  PEOPLE_VIEW_IDS,
  STATUS_VIEW_IDS,
  USER_VIEWS,
  type UserViewId,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';
import {
  reportGroups,
  reportHref,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/reports/report-sections';
import {
  BILLING_SECTIONS,
  paymentSettingsPath,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-settings-sections';
import {
  AdminSideMenu,
  findActiveItemId,
  type AdminSideMenuGroup,
  type AdminSideMenuItem,
} from './admin-side-menu';

/** What the org layout already knows about the admin menu: its base path and flags. */
export type AdminMenuOptions = {
  /** `/${orgSlug}` */
  basePath: string;
  payments: boolean;
  /** Tutoring billing settings (payments and booking on). */
  billingOperations: boolean;
  /** Sign-up rules and the organization audit log. */
  memberPolicies?: boolean;
  /** The assessment platform, for its report. */
  assessments?: boolean;
  /**
   * The Teams page: for `users.view` from the role. Someone who sees people only through
   * their teams (ADR-037) doesn't list every team.
   */
  teamsPage?: boolean;
  /**
   * The add-ons the organization has on (ADR-040 §8); their pages are left out while
   * off. Null or omitted shows every page (the API decides).
   */
  addOns?: readonly OrgAddOnKey[] | null;
  /** The caller's admin permissions; null or omitted shows every page (the API decides). */
  permissions?: readonly OrgPermissionKey[] | null;
  /**
   * The role's alone, without teams, for menus whose organization-wide pages a team
   * doesn't open (Billing, ADR-037). Omitted, `permissions` is used.
   */
  rolePermissions?: readonly OrgPermissionKey[] | null;
};

const SAFETY_PAGE_ICONS: Record<ChannelsAreaPageId, AdminSideMenuItem['icon']> = {
  support: LifeBuoy,
  moderation: ShieldCheck,
  community: MessagesSquare,
  'conversation-audit': Eye,
};

/** Whether an add-on's pages belong in the menus: unknown add-ons show them. */
export function menuHasAddOn(
  options: Pick<AdminMenuOptions, 'addOns'>,
  addOn: OrgAddOnKey,
): boolean {
  return !options.addOns || options.addOns.includes(addOn);
}

const AdminMenuContext = createContext<AdminMenuOptions | null>(null);

export function AdminMenuProvider({
  value,
  children,
}: {
  value: AdminMenuOptions;
  children: ReactNode;
}) {
  return <AdminMenuContext.Provider value={value}>{children}</AdminMenuContext.Provider>;
}

/** The org's admin menu options; null outside the org layout. */
export function useAdminMenuOptions() {
  return useContext(AdminMenuContext);
}

/**
 * Whether the organization has an add-on on, for a client component inside the org
 * layout (ADR-040 §8). Outside it, or when the layout didn't say, it counts as on and the
 * API decides.
 */
export function useAddOn(addOn: OrgAddOnKey): boolean {
  const options = useContext(AdminMenuContext);
  return !options || menuHasAddOn(options, addOn);
}

export type AdminArea =
  | 'settings'
  | 'billing'
  | 'assessments'
  | 'system'
  | 'users'
  | 'classrooms'
  | 'channels'
  | 'reports';

const AREA_LABELS: Record<AdminArea, string> = {
  settings: 'Settings',
  billing: 'Billing',
  assessments: 'Assessments',
  system: 'System',
  users: 'Users',
  classrooms: 'Classrooms',
  channels: 'Channels',
  reports: 'Reports',
};

/** Each admin area's menu; pages outside an area's menu show a back link instead. */
export function buildAdminAreaGroups(
  area: AdminArea,
  options: AdminMenuOptions,
): AdminSideMenuGroup[] {
  const admin = `${options.basePath}/admin`;
  switch (area) {
    case 'settings': {
      const payments = `${admin}/settings/payments`;
      const can = adminPermissionCheck(options.permissions);
      const organization: AdminSideMenuItem[] = [
        ...(can('settings.general')
          ? [
              {
                id: 'general',
                label: 'General',
                href: `${admin}/settings/general`,
                icon: Settings,
              },
              {
                id: 'add-ons',
                label: 'Add-ons',
                href: `${admin}/settings/add-ons`,
                icon: Puzzle,
              },
            ]
          : []),
        ...(can('settings.subjects')
          ? [
              {
                id: 'subjects',
                label: 'Subjects',
                href: `${admin}/settings/subjects`,
                icon: BookOpen,
              },
            ]
          : []),
        ...(can('tutors.options')
          ? [
              {
                id: 'tutor-options',
                label: 'Tutor options',
                href: `${admin}/settings/tutor-options`,
                icon: UserCog,
              },
            ]
          : []),
        ...(can('settings.general')
          ? [
              {
                id: 'classrooms',
                label: 'Classrooms',
                href: `${admin}/settings/classrooms`,
                icon: School,
              },
            ]
          : []),
        ...(can('settings.messaging')
          ? [
              {
                id: 'messaging',
                label: 'Messaging',
                href: `${admin}/settings/messaging`,
                icon: MessageSquare,
              },
            ]
          : []),
        ...(options.memberPolicies && can('settings.signup')
          ? [
              {
                id: 'signup',
                label: 'Sign-up & joining',
                href: `${admin}/settings/signup`,
                icon: UserPlus,
              },
            ]
          : []),
        ...(can('roles.manage')
          ? [
              {
                id: 'roles',
                label: 'Roles & permissions',
                href: `${admin}/settings/roles`,
                icon: ShieldCheck,
              },
            ]
          : []),
      ];
      const groups: AdminSideMenuGroup[] = [
        { label: 'Organization', items: organization },
        ...(options.payments && can('billing.settings')
          ? [
              {
                label: 'Payments',
                // Billing has its own entry in the main admin menu.
                items: [
                  { id: 'methods' as const, label: 'Payment methods', icon: CreditCard },
                  ...(options.billingOperations ? BILLING_SECTIONS : []),
                  { id: 'audit' as const, label: 'Audit log', icon: History },
                ].map((item) => ({
                  ...item,
                  href: paymentSettingsPath(payments, item.id),
                })),
              },
            ]
          : []),
      ];
      return groups.filter((group) => group.items.length > 0);
    }
    case 'billing':
      return billingOperationGroups(
        adminPermissionCheck(
          options.rolePermissions === undefined
            ? options.permissions
            : options.rolePermissions,
        ),
        adminPermissionCheck(options.permissions),
      ).map(({ label, sections }) => ({
        label,
        items: sections.map((section) => ({
          ...section,
          href:
            section.id === 'overview'
              ? `${admin}/billing`
              : `${admin}/billing/${section.id}`,
        })),
      }));
    case 'reports':
      return reportGroups(adminPermissionCheck(options.permissions), {
        assessments: options.assessments ?? false,
        hasAddOn: (addOn) => menuHasAddOn(options, addOn),
      }).map(({ label, reports }) => ({
        label,
        items: reports.map(({ id, label: name, icon }) => ({
          id,
          label: name,
          icon,
          href: reportHref(options.basePath, id),
        })),
      }));
    case 'assessments': {
      // A team gives assessments on its classrooms' deliveries only; the library and the
      // overview are the role's (ADR-037).
      const library =
        options.rolePermissions == null ||
        options.rolePermissions.includes('assessments.view');
      return [
        {
          label: 'Assessments',
          items: [
            {
              id: 'overview',
              label: 'Overview',
              href: `${admin}/assessments`,
              icon: LayoutDashboard,
            },
            {
              id: 'curriculum',
              label: 'Curriculum',
              href: `${admin}/assessments/curriculum`,
              icon: ListTree,
            },
            {
              id: 'items',
              label: 'Item Bank',
              href: `${admin}/assessments/items`,
              icon: Library,
            },
            {
              id: 'tests',
              label: 'Tests',
              href: `${admin}/assessments/tests`,
              icon: ClipboardList,
            },
            {
              id: 'deliveries',
              label: 'Deliveries',
              href: `${admin}/assessments/deliveries`,
              icon: Send,
            },
          ].filter((item) => library || item.id === 'deliveries'),
        },
      ];
    }
    case 'system': {
      const can = adminPermissionCheck(options.permissions);
      const seesJobs = can('activity.view');
      const job = (id: string, label: string, icon: AdminSideMenuItem['icon']) => ({
        id,
        label,
        href: `${admin}/activity/${id}`,
        icon,
      });
      const groups: AdminSideMenuGroup[] = [
        {
          label: 'Jobs',
          items: [
            ...(seesJobs
              ? [
                  {
                    id: 'overview',
                    label: 'Job activity',
                    href: `${admin}/activity`,
                    icon: LayoutDashboard,
                  },
                ]
              : []),
            ...(can('settings.tools')
              ? [{ id: 'tools', label: 'Tools', href: `${admin}/tools`, icon: Wrench }]
              : []),
          ],
        },
        {
          label: 'Activity feed',
          items: [
            ...(seesJobs
              ? [
                  job('activity-generate', 'Activity generate', Sparkles),
                  job('activity-project', 'Activity project', Rss),
                ]
              : []),
            ...(can('settings.activity')
              ? [
                  {
                    id: 'activity-controls',
                    label: 'Activity controls',
                    href: `${admin}/settings/activity`,
                    icon: SlidersHorizontal,
                  },
                ]
              : []),
          ],
        },
        {
          label: 'Notifications',
          items: seesJobs
            ? [
                job('notification-prepare', 'Notification prepare', BellRing),
                job('notification-deliver', 'Notification deliver', Send),
              ]
            : [],
        },
        {
          label: 'Sessions',
          items: seesJobs
            ? [
                job('reminder-reconcile', 'Schedule reconciliation', CalendarCheck),
                job('session-reminder', 'Session reminders', AlarmClock),
                job('session-completion-check', 'Session completion checks', CircleCheck),
              ]
            : [],
        },
        {
          label: 'Records',
          items: [
            ...(options.memberPolicies && can('audit.view')
              ? [
                  {
                    id: 'org-audit',
                    label: 'Admin audit log',
                    href: `${admin}/settings/audit`,
                    icon: ScrollText,
                  },
                ]
              : []),
          ],
        },
      ];
      return groups.filter((group) => group.items.length > 0);
    }
    case 'users': {
      const view = (id: UserViewId): AdminSideMenuItem => ({
        id,
        label: USER_VIEWS[id].label,
        href: id === 'all' ? `${admin}/users` : `${admin}/users/${id}`,
        icon: USER_VIEWS[id].icon,
      });
      const family = (id: FamilyViewId): AdminSideMenuItem => ({
        id: id === 'all' ? 'families' : `families-${id}`,
        label: FAMILY_VIEWS[id].label,
        href: id === 'all' ? `${admin}/users/families` : `${admin}/users/families/${id}`,
        icon: FAMILY_VIEWS[id].icon,
      });
      // Leads and teams are the Dedicated staff & teams add-on (ADR-040 §8).
      const dedicated = menuHasAddOn(options, 'dedicated_staff');
      return [
        { label: 'People', items: PEOPLE_VIEW_IDS.map(view) },
        { label: 'Status', items: STATUS_VIEW_IDS.map(view) },
        {
          label: 'Families',
          items: [
            family('all'),
            ...(dedicated ? [family('mine'), family('needs-lead')] : []),
            family('archived'),
          ],
        },
        {
          label: 'Staffing',
          // Staff teams (ADR-036), one sub-page each (ADR-040 §2).
          items:
            dedicated && options.teamsPage !== false
              ? [
                  {
                    id: 'teams',
                    label: 'Teams',
                    href: `${admin}/users/teams`,
                    icon: UsersRound,
                  },
                  {
                    id: 'teams-routing',
                    label: 'Support routing',
                    href: `${admin}/users/teams/support-routing`,
                    icon: Signpost,
                  },
                  {
                    id: 'teams-newcomers',
                    label: 'Newcomers',
                    href: `${admin}/users/teams/newcomers`,
                    icon: UserPlus,
                  },
                ]
              : [],
        },
      ].filter((group) => group.items.length > 0);
    }
    case 'classrooms': {
      const view = (id: ClassroomViewId): AdminSideMenuItem => ({
        id,
        label: CLASSROOM_VIEWS[id].label,
        href: id === 'all' ? `${admin}/classrooms` : `${admin}/classrooms/${id}`,
        icon: CLASSROOM_VIEWS[id].icon,
      });
      return [
        {
          label: 'Classrooms',
          items: [
            ...CLASSROOM_LIST_VIEW_IDS.map(view),
            ...(menuHasAddOn(options, 'dedicated_staff')
              ? CLASSROOM_STAFF_VIEW_IDS.map(view)
              : []),
          ],
        },
        { label: 'Status', items: CLASSROOM_STATUS_VIEW_IDS.map(view) },
        {
          label: 'Sessions',
          items: [
            {
              id: 'sessions',
              label: 'Completed sessions',
              href: `${admin}/attendance/sessions`,
              icon: CalendarCheck,
            },
          ],
        },
      ];
    }
    case 'channels': {
      const view = (id: ChannelViewId): AdminSideMenuItem => ({
        id,
        label: CHANNEL_VIEWS[id].label,
        href: id === 'all' ? `${admin}/channels` : `${admin}/channels/${id}`,
        icon: CHANNEL_VIEWS[id].icon,
      });
      const can = adminPermissionCheck(options.permissions);
      const lists = can('channels.view');
      // Support, reports, community and auditing sit beside the channel lists, each behind its
      // own permission, so a moderator without channels.view still has a menu here.
      const safety: AdminSideMenuItem[] = channelsAreaSafetyPages(can, {
        community: menuHasAddOn(options, 'community_channels'),
      }).map(({ id, label, path }) => ({
        id,
        label,
        href: `${admin}/${path}`,
        icon: SAFETY_PAGE_ICONS[id],
      }));
      const groups: AdminSideMenuGroup[] = [
        { label: 'Conversations', items: lists ? CHANNEL_LIST_VIEW_IDS.map(view) : [] },
        { label: 'Safety & support', items: safety },
        { label: 'Type', items: lists ? CHANNEL_TYPE_VIEW_IDS.map(view) : [] },
        { label: 'Purpose', items: lists ? CHANNEL_PURPOSE_VIEW_IDS.map(view) : [] },
        { label: 'Status', items: lists ? CHANNEL_STATUS_VIEW_IDS.map(view) : [] },
      ];
      return groups.filter((group) => group.items.length > 0);
    }
  }
}

/**
 * The menu entry for a URL in any area, by its longest matching path. `key` names the
 * area too, because two areas can use the same id.
 */
export function findAdminMenuPage(
  options: AdminMenuOptions,
  pathname: string,
): { key: string; icon: AdminSideMenuItem['icon'] } | undefined {
  if (!pathname.startsWith(`${options.basePath}/admin`)) return undefined;
  const groups = (Object.keys(AREA_LABELS) as AdminArea[]).flatMap((area) =>
    buildAdminAreaGroups(area, options).map((group) => ({
      ...group,
      items: group.items.map((item) => ({ ...item, id: `${area}:${item.id}` })),
    })),
  );
  const key = findActiveItemId(groups, pathname);
  const item = groups.flatMap(({ items }) => items).find(({ id }) => id === key);
  return item ? { key: item.id, icon: item.icon } : undefined;
}

/**
 * An admin area's grouped side menu, for `AdminPageShell`'s `menu`. Pages whose
 * sections share a path pass `activeId`; otherwise the URL picks the current link.
 */
export function AdminAreaMenu({
  area,
  activeId,
}: {
  area: AdminArea;
  activeId?: string;
}) {
  const options = useContext(AdminMenuContext);
  if (!options) return null;
  return (
    <AdminSideMenu
      label={AREA_LABELS[area]}
      groups={buildAdminAreaGroups(area, options)}
      activeId={activeId}
    />
  );
}
