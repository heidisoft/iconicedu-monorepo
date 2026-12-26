import type { ComponentType } from 'react';
import {
  Banknote,
  CalendarCheck,
  CalendarPlus,
  GraduationCap,
  House,
  LayoutDashboard,
  Presentation,
  UserCheck,
} from 'lucide-react';
import {
  REPORT_ADD_ONS,
  REPORT_PERMISSIONS,
  type OrgAddOnKey,
  REPORT_PRESETS,
  type OrgPermissionKey,
  type ReportId,
  type ReportPreset,
} from '@iconicedu/shared-types';

export type ReportSection = {
  id: ReportId;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
};

/** The reports as the side menu groups them. The API checks each one's permission. */
export const REPORT_GROUPS: ReadonlyArray<{
  label: string;
  reports: readonly ReportSection[];
}> = [
  {
    label: 'Summary',
    reports: [
      {
        id: 'overview',
        label: 'Overview',
        description: 'How the organization is doing, at a glance.',
        icon: LayoutDashboard,
      },
    ],
  },
  {
    label: 'Teaching',
    reports: [
      {
        id: 'sessions',
        label: 'Sessions & attendance',
        description: 'Sessions taught, who came, and what went wrong.',
        icon: CalendarCheck,
      },
      {
        id: 'tutors',
        label: 'Tutors',
        description: 'How much each tutor teaches, and how families rate it.',
        icon: Presentation,
      },
      {
        id: 'learning',
        label: 'Learning',
        description: 'Assessment results, and the skills students find hardest.',
        icon: GraduationCap,
      },
    ],
  },
  {
    label: 'Business',
    reports: [
      {
        id: 'people',
        label: 'Students & families',
        description: 'Who is joining, who keeps learning, and who has gone quiet.',
        icon: House,
      },
      {
        id: 'staff',
        label: 'Dedicated staff',
        description:
          'What each person looks after, families without a lead, and how fast families get a first reply.',
        icon: UserCheck,
      },
      {
        id: 'enrollments',
        label: 'Bookings & enrollments',
        description: 'Enrollments won and lost, and how bookings end.',
        icon: CalendarPlus,
      },
      {
        id: 'finance',
        label: 'Finance',
        description:
          'Money in, lesson revenue and margin. Billing → Reports has the line-by-line lists.',
        icon: Banknote,
      },
    ],
  },
];

export function reportSection(id: ReportId): ReportSection {
  return REPORT_GROUPS.flatMap(({ reports }) => reports).find(
    (report) => report.id === id,
  )!;
}

export function reportHref(basePath: string, id: ReportId): string {
  const base = `${basePath}/admin/reports`;
  return id === 'overview' ? base : `${base}/${id}`;
}

/**
 * The menu groups, keeping only the reports the caller may open. Learning also needs the
 * assessments flag, and a report of an add-on needs it on (ADR-040 §8).
 */
export function reportGroups(
  can: (permission: OrgPermissionKey) => boolean,
  {
    assessments,
    hasAddOn = () => true,
  }: { assessments: boolean; hasAddOn?: (addOn: OrgAddOnKey) => boolean },
) {
  return REPORT_GROUPS.map(({ label, reports }) => ({
    label,
    reports: reports.filter(({ id }) => {
      const addOn = REPORT_ADD_ONS[id];
      return (
        can(REPORT_PERMISSIONS[id]) &&
        (id !== 'learning' || assessments) &&
        (!addOn || hasAddOn(addOn))
      );
    }),
  })).filter(({ reports }) => reports.length > 0);
}

export const PRESET_LABELS: Record<ReportPreset, string> = {
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  '12m': '12 months',
  this_month: 'This month',
  last_month: 'Last month',
};

export const DEFAULT_PRESET: ReportPreset = '30d';

type SearchParams = Record<string, string | string[] | undefined>;

export type ReportPageQuery = {
  range?: ReportPreset;
  from?: string;
  to?: string;
  currency?: string;
};

/** What the page's URL asks for. The API checks the dates. */
export function readReportQuery(params: SearchParams): ReportPageQuery {
  const text = (key: string) => {
    const value = params[key];
    return typeof value === 'string' && value ? value : undefined;
  };
  const currency = text('currency');
  const range = REPORT_PRESETS.find((preset) => preset === text('range'));
  const from = text('from');
  const to = text('to');
  const dates =
    range || (!from && !to) ? { range: range ?? DEFAULT_PRESET } : { from, to };
  return { ...dates, ...(currency ? { currency } : {}) };
}

export function reportQueryString(query: ReportPageQuery): string {
  return new URLSearchParams(
    Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
}

/** Shared with the placeholder. Rows of four or three, whichever leaves no gap. */
export function metricGridClass(count: number): string {
  return `grid grid-cols-1 gap-3 min-[22rem]:grid-cols-2 ${count % 4 === 0 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`;
}
