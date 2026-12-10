import {
  BadgeCheck,
  Banknote,
  BarChart3,
  CalendarPlus,
  ClipboardCheck,
  Clock,
  FileText,
  Landmark,
  LayoutDashboard,
  Link2,
  Power,
  TriangleAlert,
  Undo2,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';

/** Billing operations' sections, grouped as the side menu shows them. */
export const BILLING_OPERATION_GROUPS = [
  {
    label: 'Daily',
    sections: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'exceptions', label: 'Exception queue', icon: TriangleAlert },
      { id: 'past-due', label: 'Past due', icon: Clock },
    ],
  },
  {
    label: 'Families',
    sections: [
      { id: 'families', label: 'Families', icon: Users },
      { id: 'booking', label: 'Book for a family', icon: CalendarPlus },
      { id: 'documents', label: 'Bills and top-ups', icon: FileText },
      { id: 'payments', label: 'Payments received', icon: Banknote },
      { id: 'refunds', label: 'Refunds', icon: Undo2 },
      { id: 'legacy', label: 'Legacy payment links', icon: Link2 },
    ],
  },
  {
    label: 'Month end',
    sections: [
      { id: 'review', label: 'Month-end review', icon: ClipboardCheck },
      { id: 'payouts', label: 'Payouts to bank', icon: Landmark },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    label: 'Classrooms',
    sections: [
      { id: 'activation', label: 'Classroom activation', icon: Power },
      { id: 'tools', label: 'Classroom tools', icon: Wrench },
    ],
  },
  {
    label: 'Tutors',
    sections: [
      { id: 'tutor-rates', label: 'Rate approvals', icon: BadgeCheck },
      { id: 'tutor-earnings', label: 'Tutor earnings', icon: Wallet },
    ],
  },
] as const;

export type BillingOperationSection =
  (typeof BILLING_OPERATION_GROUPS)[number]['sections'][number]['id'];

const SECTION_IDS: readonly string[] = BILLING_OPERATION_GROUPS.flatMap(({ sections }) =>
  sections.map(({ id }) => id),
);

/** The section a `?section=` value opens; anything unknown opens the overview. */
export function resolveBillingSection(
  section: string | undefined,
): BillingOperationSection {
  return (
    section && SECTION_IDS.includes(section) ? section : 'overview'
  ) as BillingOperationSection;
}
