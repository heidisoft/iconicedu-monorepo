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
        description:
          'Month-end review, bills and top-ups, refunds, payment exceptions, classroom activation and booking for families. Every action is recorded in the billing audit log.',
        icon: LayoutDashboard,
        permission: 'billing.view',
      },
      {
        id: 'exceptions',
        label: 'Exception queue',
        description: 'Payments and bills that need someone to look at them.',
        icon: TriangleAlert,
        permission: 'billing.view',
      },
      {
        id: 'past-due',
        label: 'Past due',
        description: 'Classrooms with unpaid bills, and bookings waiting for approval.',
        icon: Clock,
        permission: 'billing.view',
      },
    ],
  },
  {
    label: 'Families',
    sections: [
      {
        id: 'families',
        label: 'Families',
        description: 'Each family’s balance, credit, payments and billing currency.',
        icon: Users,
        permission: 'billing.view',
        team: true,
      },
      {
        id: 'booking',
        label: 'Book for a family',
        description: 'Book a class for a family that asks you to.',
        icon: CalendarPlus,
        permission: 'billing.operate',
      },
      {
        id: 'documents',
        label: 'Bills and top-ups',
        description: 'Every monthly bill, top-up and credit note, and where each stands.',
        icon: FileText,
        permission: 'billing.view',
      },
      {
        id: 'payments',
        label: 'Payments received',
        description: 'Payments families have made, by card or outside the app.',
        icon: Banknote,
        permission: 'billing.view',
      },
      {
        id: 'refunds',
        label: 'Refunds',
        description: 'Refunds to approve, and those already sent.',
        icon: Undo2,
        permission: 'billing.refund',
        team: true,
      },
      {
        id: 'legacy',
        label: 'Legacy payment links',
        description: 'Payments made before monthly billing, turned into credit.',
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
        description: 'Check this month’s draft bills before they go to families.',
        icon: ClipboardCheck,
        permission: 'billing.close',
      },
      {
        id: 'payouts',
        label: 'Payouts to bank',
        description: 'Money Stripe has sent to the academy’s bank account.',
        icon: Landmark,
        permission: 'billing.view',
      },
      {
        id: 'reports',
        label: 'Reports',
        description: 'Billing totals for a period, to read or export.',
        icon: BarChart3,
        permission: 'billing.view',
      },
    ],
  },
  {
    label: 'Classrooms',
    sections: [
      {
        id: 'activation',
        label: 'Classroom activation',
        description: 'Move existing classrooms onto monthly billing.',
        icon: Power,
        permission: 'billing.operate',
      },
      // ADR-043 §5: a student's new grade doesn't change their price until staff accept it.
      {
        id: 'grade-changes',
        label: 'Grade changes',
        description:
          'Students who moved to a grade with another price. Families keep paying what they pay now until you choose the new price here.',
        icon: GraduationCap,
        permission: 'billing.operate',
      },
      {
        id: 'tools',
        label: 'Classroom tools',
        description:
          'Change how a classroom pays, let a lesson through, or change its lessons.',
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
        description:
          'Rates tutors have asked for. An approved rate applies to lessons from its start date, or after the family’s notice when it raises their price.',
        icon: BadgeCheck,
        permission: 'billing.close',
      },
      // ADR-040 §7: tutor earnings in four sections.
      {
        id: 'tutor-earnings',
        label: 'Tutor earnings',
        description:
          'What each tutor earned this month: payable now, waiting for a family to pay, and already paid out.',
        icon: Wallet,
        permission: 'billing.view',
      },
      {
        id: 'tutor-cover-ups',
        label: 'Cover-ups owed',
        description:
          'Minutes a tutor still owes a learner after a short lesson. Confirm them once delivered, or return the family’s share as credit.',
        icon: Timer,
        permission: 'billing.view',
      },
      {
        id: 'tutor-payouts',
        label: 'Tutor payouts',
        description:
          'Pay tutors outside the app, then record each payout here. A wrong one is voided or corrected, never deleted.',
        icon: HandCoins,
        permission: 'billing.view',
      },
      {
        id: 'tutor-margin',
        label: 'Margin',
        description: 'What families paid less tutor pay, before Stripe’s fees.',
        icon: TrendingUp,
        permission: 'billing.view',
      },
      {
        id: 'proposals',
        label: 'Tutor offers',
        description: 'Extra lessons and new classes tutors have offered families.',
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

/** A section's page heading: its menu name, and what it is for. */
export function billingSectionHeading(section: BillingOperationSection) {
  const { label, description } = BILLING_OPERATION_GROUPS.flatMap<{
    id: BillingOperationSection;
    label: string;
    description: string;
  }>(({ sections }) => [...sections]).find(({ id }) => id === section)!;
  return { title: section === 'overview' ? 'Billing' : label, description };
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
