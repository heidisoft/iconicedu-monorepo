import {
  BadgeCheck,
  Banknote,
  BarChart3,
  CalendarPlus,
  ClipboardCheck,
  Clock,
  FileText,
  GraduationCap,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Link2,
  MessageSquarePlus,
  Power,
  Timer,
  TrendingUp,
  TriangleAlert,
  Undo2,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { OrgPermissionKey } from '@iconicedu/shared-types';

/**
 * Billing operations' sections, grouped as the side menu shows them, with the
 * permission each is for (ADR-014). The API checks every call on its own. `team` sections
 * also open from a team's permission, showing only the team's families (ADR-037); the
 * rest are organization-wide and need the role.
 */
export const BILLING_OPERATION_GROUPS = [
  {
    label: 'Daily',
    sections: [
      {
        id: 'overview',
        label: 'Overview',
        icon: LayoutDashboard,
        permission: 'billing.view',
      },
      {
        id: 'exceptions',
        label: 'Exception queue',
        icon: TriangleAlert,
        permission: 'billing.view',
      },
      { id: 'past-due', label: 'Past due', icon: Clock, permission: 'billing.view' },
    ],
  },
  {
    label: 'Families',
    sections: [
      {
        id: 'families',
        label: 'Families',
        icon: Users,
        permission: 'billing.view',
        team: true,
      },
      {
        id: 'booking',
        label: 'Book for a family',
        icon: CalendarPlus,
        permission: 'billing.operate',
      },
      {
        id: 'documents',
        label: 'Bills and top-ups',
        icon: FileText,
        permission: 'billing.view',
      },
      {
        id: 'payments',
        label: 'Payments received',
        icon: Banknote,
        permission: 'billing.view',
      },
      {
        id: 'refunds',
        label: 'Refunds',
        icon: Undo2,
        permission: 'billing.refund',
        team: true,
      },
      {
        id: 'legacy',
        label: 'Legacy payment links',
        icon: Link2,
        permission: 'billing.operate',
      },
    ],
  },
  {
    label: 'Month end',
    sections: [
      {
        id: 'review',
        label: 'Month-end review',
        icon: ClipboardCheck,
        permission: 'billing.close',
      },
      {
        id: 'payouts',
        label: 'Payouts to bank',
        icon: Landmark,
        permission: 'billing.view',
      },
      { id: 'reports', label: 'Reports', icon: BarChart3, permission: 'billing.view' },
    ],
  },
  {
    label: 'Classrooms',
    sections: [
      {
        id: 'activation',
        label: 'Classroom activation',
        icon: Power,
        permission: 'billing.operate',
      },
      // ADR-043 §5: a student's new grade doesn't change their price until staff accept it.
      {
        id: 'grade-changes',
        label: 'Grade changes',
        icon: GraduationCap,
        permission: 'billing.operate',
      },
      {
        id: 'tools',
        label: 'Classroom tools',
        icon: Wrench,
        permission: 'billing.operate',
      },
    ],
  },
  {
    label: 'Tutors',
    sections: [
      {
        id: 'tutor-rates',
        label: 'Rate approvals',
        icon: BadgeCheck,
        permission: 'billing.close',
      },
      // ADR-040 §7: tutor earnings in four sections.
      {
        id: 'tutor-earnings',
        label: 'Tutor earnings',
        icon: Wallet,
        permission: 'billing.view',
      },
      {
        id: 'tutor-cover-ups',
        label: 'Cover-ups owed',
        icon: Timer,
        permission: 'billing.view',
      },
      {
        id: 'tutor-payouts',
        label: 'Tutor payouts',
        icon: HandCoins,
        permission: 'billing.view',
      },
      {
        id: 'tutor-margin',
        label: 'Margin',
        icon: TrendingUp,
        permission: 'billing.view',
      },
      {
        id: 'proposals',
        label: 'Tutor offers',
        icon: MessageSquarePlus,
        permission: 'billing.view',
      },
    ],
  },
] as const;

export type BillingOperationSection =
  (typeof BILLING_OPERATION_GROUPS)[number]['sections'][number]['id'];

type SectionRule = {
  id: BillingOperationSection;
  permission: OrgPermissionKey;
  team?: boolean;
};

const ALL_SECTIONS: ReadonlyArray<SectionRule> = BILLING_OPERATION_GROUPS.flatMap(
  ({ sections }): ReadonlyArray<SectionRule> => sections,
);

type Check = (permission: OrgPermissionKey) => boolean;

/** Whether a section opens: from the role, or for a `team` section from a team too. */
function opens(section: SectionRule, can: Check, teamCan: Check) {
  return (
    can(section.permission) || (Boolean(section.team) && teamCan(section.permission))
  );
}

/**
 * The section a legacy `?section=` value opens. Anything unknown, or a section the caller
 * may not use, opens the overview (which needs only `billing.view` from the role), or for
 * someone with billing only through a team, the first section they may use.
 */
export function resolveBillingSection(
  section: string | undefined,
  /** The role's permissions. */
  can: Check = () => true,
  /** Permissions from a team as well (ADR-037), for the `team` sections. */
  teamCan: Check = () => false,
): BillingOperationSection {
  const match = ALL_SECTIONS.find(({ id }) => id === section);
  if (match && opens(match, can, teamCan)) return match.id;
  if (can('billing.view')) return 'overview';
  return ALL_SECTIONS.find((rule) => opens(rule, can, teamCan))?.id ?? 'overview';
}

export function billingSectionHref(
  orgSlug: string,
  section: BillingOperationSection,
): string {
  const base = `/${orgSlug}/admin/billing`;
  return section === 'overview' ? base : `${base}/${section}`;
}

/** The menu groups, keeping only the sections the caller may use. */
export function billingOperationGroups(can: Check, teamCan: Check = () => false) {
  return BILLING_OPERATION_GROUPS.map(({ label, sections }) => ({
    label,
    sections: sections.filter((section) => opens(section as SectionRule, can, teamCan)),
  })).filter(({ sections }) => sections.length > 0);
}
