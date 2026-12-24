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
  History,
  ScrollText,
  LayoutDashboard,
  Library,
  ListTree,
  MessageSquare,
  Rss,
  School,
  SlidersHorizontal,
  Send,
  Settings,
  ShieldCheck,
  UserCog,
  Sparkles,
  UserPlus,
  Wrench,
} from 'lucide-react';
import type { OrgPermissionKey } from '@iconicedu/shared-types';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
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
  /** The screen for auditing direct messages. */
  conversationAudit?: boolean;
  /** The assessment platform, for its report. */
  assessments?: boolean;
  /** Dedicated staff: the Mine and Needs a lead lists. */
  dedicatedStaff?: boolean;
  /** The caller's admin permissions; null or omitted shows every page (the API decides). */
  permissions?: readonly OrgPermissionKey[] | null;
};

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
      return billingOperationGroups(adminPermissionCheck(options.permissions)).map(
        ({ label, sections }) => ({
          label,
          items: sections.map((section) => ({
            ...section,
            href:
              section.id === 'overview'
                ? `${admin}/billing`
                : `${admin}/billing/${section.id}`,
          })),
        }),
      );
    case 'reports':
      return reportGroups(adminPermissionCheck(options.permissions), {
        assessments: options.assessments ?? false,
        dedicatedStaff: options.dedicatedStaff ?? false,
      }).map(({ label, reports }) => ({
        label,
        items: reports.map(({ id, label: name, icon }) => ({
          id,
          label: name,
          icon,
          href: reportHref(options.basePath, id),
        })),
      }));
    case 'assessments':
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
          ],
        },
      ];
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
            ...(options.conversationAudit && can('messages.audit')
              ? [
                  {
                    id: 'conversation-audit',
                    label: 'Audit direct messages',
                    href: `${admin}/settings/conversation-audit`,
                    icon: ShieldCheck,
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
      return [
        { label: 'People', items: PEOPLE_VIEW_IDS.map(view) },
        { label: 'Status', items: STATUS_VIEW_IDS.map(view) },
        {
          label: 'Families',
          items: [
            family('all'),
            ...(options.dedicatedStaff ? [family('mine'), family('needs-lead')] : []),
          ],
        },
      ];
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
            ...(options.dedicatedStaff ? CLASSROOM_STAFF_VIEW_IDS.map(view) : []),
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
      return [
        { label: 'Conversations', items: CHANNEL_LIST_VIEW_IDS.map(view) },
        { label: 'Type', items: CHANNEL_TYPE_VIEW_IDS.map(view) },
        { label: 'Purpose', items: CHANNEL_PURPOSE_VIEW_IDS.map(view) },
        { label: 'Status', items: CHANNEL_STATUS_VIEW_IDS.map(view) },
      ];
    }
  }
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
