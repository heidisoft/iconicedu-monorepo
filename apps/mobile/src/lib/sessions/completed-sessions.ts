import {
  attendanceActionLabel,
  attendanceDecisionLines,
  attendanceProposalSummary,
  getCompletionParticipants,
  hasOpenReport,
  sessionBillingOf,
  type AdminSessionCompletionVM,
  type SessionAttendanceBillingVM,
  type SessionBilling,
  type SessionCompletionConfirmedBy,
  type SessionCompletionVM,
} from '@iconicedu/shared-types';
import { problemLabel } from '@/lib/sessions/problem-categories';

export type CompletedSessionsTab = 'completed' | 'pending';

/**
 * Staff/admins read the org-wide admin list, which the API clamps to a rolling
 * three-month window. Stop the month picker at the current month plus the two
 * before it so an admin never lands on a month the API has only partly returned.
 */
export const ADMIN_MIN_MONTH_OFFSET = -2;

export type MonthRange = {
  /** `YYYY-MM`, used in query keys. */
  monthKey: string;
  /** Inclusive start of the month in the device's local time, as ISO. */
  start: string;
  /** Exclusive end (first instant of the next month), as ISO. */
  end: string;
  /** e.g. "November 2026". */
  label: string;
};

/**
 * Local-time month bounds `offset` months from `now` (0 = this month, -1 = last
 * month). Mirrors useCompletedSessions' currentMonthRange so month 0 reports the
 * exact same window as the home tile's count.
 */
export function monthRange(offset: number, now = new Date()): MonthRange {
  const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  return {
    monthKey: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
    start: start.toISOString(),
    end: end.toISOString(),
    label: start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
  };
}

/** One row on the screen, shared by the per-profile and the admin lists. */
export type CompletedSessionRow = {
  id: string;
  /** Classroom conversation opened when the completed session is pressed. */
  classroomChannelId: string | null;
  title: string;
  /** When the session started, so sessions crossing midnight keep their start date. */
  startsAt: string;
  sessionEndAt: string;
  /** Student name(s) shown next to the time, if known. */
  subtitle: string | null;
  statusLabel: string;
  awaitingConfirmation: boolean;
  rating: number | null;
  /** The viewer's own completion row; null on the admin org-wide list. */
  completion: SessionCompletionVM | null;
  /** Who marked it complete, from the viewer's own row. */
  confirmedBy: SessionCompletionConfirmedBy | null;
  /** How many participants reported it as wrongly marked complete. */
  reportCount: number;
  /**
   * Marked complete without the viewer (staff or the system) and not yet
   * reported, so the viewer may report it as wrong.
   */
  reportable: boolean;
  /** Completed but never rated (including a skipped rating), so it can be rated. */
  ratable: boolean;
  /** What staff see and can do about it; only on the admin org-wide list. */
  staff?: StaffSession;
};

export type StaffSession = {
  session: AdminSessionCompletionVM;
  /** Its billed students; null when nobody is billed for it. */
  billing: SessionBilling | null;
  scheduledMinutes: number;
  /** Already confirmed or recorded, so recording again is a correction. */
  settled: boolean;
  state: 'waiting' | 'reported' | 'recorded' | 'open';
  /** What was recorded or reported, a line each. */
  lines: string[];
  /** The reason behind the lines, or what they mean for the charge. */
  note: string | null;
  /** `attendance` opens the form; `confirm` settles a session nobody is billed for. */
  action: { kind: 'attendance' | 'confirm'; label: string } | null;
  canReportProblem: boolean;
};

function sessionTitle(title: string | null | undefined) {
  return title?.trim() || 'Session';
}

const CONFIRMED_BY_LABELS: Record<SessionCompletionConfirmedBy, string> = {
  self: 'Confirmed',
  staff: 'Marked by staff',
  system: 'Auto-confirmed',
};

function resolveConfirmedBy(
  completion: SessionCompletionVM,
): SessionCompletionConfirmedBy | null {
  if (completion.confirmedBy) return completion.confirmedBy;
  // Older API deployments omit confirmedBy; fall back to the status alone.
  if (completion.status === 'auto_confirmed') return 'system';
  if (completion.status === 'confirmed') return 'self';
  return null;
}

export function fromProfileCompletion(
  completion: SessionCompletionVM,
): CompletedSessionRow {
  const awaitingConfirmation = completion.status === 'pending';
  const confirmedBy = resolveConfirmedBy(completion);
  const reported = Boolean(completion.report);
  return {
    id: completion.id,
    classroomChannelId: completion.channelId ?? null,
    title: sessionTitle(completion.sessionTitle),
    startsAt: completion.occurrenceKey,
    sessionEndAt: completion.sessionEndAt,
    subtitle: completion.studentName?.trim() || null,
    statusLabel: awaitingConfirmation
      ? 'Awaiting confirmation'
      : confirmedBy
        ? CONFIRMED_BY_LABELS[confirmedBy]
        : 'Confirmed',
    awaitingConfirmation,
    rating: completion.rating ?? null,
    completion,
    confirmedBy,
    reportCount: reported ? 1 : 0,
    reportable: !reported && (confirmedBy === 'staff' || confirmedBy === 'system'),
    ratable: confirmedBy !== null && completion.rating == null,
  };
}

/**
 * What staff see about a session and can do next: web's Completed sessions rules. While
 * `billing` is missing, nothing can be done, since billed and unbilled sessions are settled
 * differently.
 */
function staffSession(
  session: AdminSessionCompletionVM,
  billing: SessionAttendanceBillingVM | undefined,
): StaffSession {
  const billed = sessionBillingOf(session, billing);
  const decisions = billed?.decisions ?? [];
  const participants = getCompletionParticipants(session);
  const needsConfirmation = participants.some((person) => person.status !== 'confirmed');
  // A decision closes the answers it overrules as disputed, so the method alone only
  // means a problem while nothing was decided.
  const reported =
    hasOpenReport(session, decisions) ||
    (!decisions.length && session.completionMethod === 'disputed');
  const state = billed?.proposal
    ? 'waiting'
    : reported
      ? 'reported'
      : decisions.length
        ? 'recorded'
        : 'open';
  const settled = state === 'recorded' || (state === 'open' && !needsConfirmation);

  let lines: string[] = [];
  let note: string | null = null;
  if (billed?.proposal) {
    const { recordedByName, reason } = billed.proposal;
    lines = [attendanceProposalSummary(billed.proposal, billed.students)];
    note = recordedByName ? `${recordedByName}: ${reason}` : reason;
  } else if (state === 'reported') {
    lines = participants
      .filter((person) => person.status === 'disputed' && person.disputeDetails)
      .map((person) => {
        const { category, reason } = person.disputeDetails!;
        const role = person.role === 'educator' ? 'Tutor' : 'Parent';
        return `${person.displayName} (${role}): ${problemLabel(category)}${reason ? `. ${reason}` : ''}`;
      });
    if (billed)
      note = `Not charged until ${billed.canDecide ? 'you record what happened' : 'staff settle it'}.`;
  } else if (billed && decisions.length) {
    lines = attendanceDecisionLines(billed);
    note = decisions[0]!.reason;
  }

  let action: StaffSession['action'] = null;
  if (billed) {
    // An approver's decision is final for everyone else, until a new report.
    if (state !== 'recorded' || billed.canDecide)
      action = { kind: 'attendance', label: attendanceActionLabel(billed, settled) };
  } else if (billing && (needsConfirmation || state === 'reported')) {
    action = {
      kind: 'confirm',
      label: state === 'reported' ? 'Confirm anyway' : 'Confirm',
    };
  }

  return {
    session,
    billing: billed,
    scheduledMinutes: Math.round(
      (Date.parse(session.sessionEndAt) - Date.parse(session.occurrenceKey)) / 60_000,
    ),
    settled,
    state,
    lines,
    note,
    action,
    canReportProblem: Boolean(billing) && state === 'open' && needsConfirmation,
  };
}

const STAFF_STATUS_LABEL = {
  waiting: 'Waiting for approval',
  reported: 'Problem reported',
  recorded: 'Recorded',
} as const;

function adminRow(
  item: AdminSessionCompletionVM,
  billing: SessionAttendanceBillingVM | undefined,
): CompletedSessionRow {
  const staff = staffSession(item, billing);
  return {
    id: item.id,
    classroomChannelId: item.channelId ?? null,
    title: sessionTitle(item.sessionTitle ?? item.learningSpaceTitle),
    startsAt: item.occurrenceKey,
    sessionEndAt: item.sessionEndAt,
    subtitle: item.studentNames.length ? item.studentNames.join(', ') : null,
    statusLabel:
      staff.state !== 'open'
        ? STAFF_STATUS_LABEL[staff.state]
        : item.completionMethod === 'pending'
          ? 'Awaiting confirmation'
          : item.completionMethod === 'auto_confirmed'
            ? 'Auto-confirmed'
            : 'Confirmed',
    awaitingConfirmation: staff.state === 'open' && item.completionMethod === 'pending',
    rating: item.averageRating ?? null,
    completion: null,
    confirmedBy: null,
    reportCount: item.reports?.length ?? 0,
    reportable: false,
    ratable: false,
    staff,
  };
}

/**
 * Splits the admin occurrence list into the two tabs, newest session first. The second
 * tab holds what still needs somebody: unanswered, reported, or waiting for approval.
 */
export function adminRowsByTab(
  items: AdminSessionCompletionVM[],
  billing?: SessionAttendanceBillingVM,
): Record<CompletedSessionsTab, CompletedSessionRow[]> {
  const rows: Record<CompletedSessionsTab, CompletedSessionRow[]> = {
    completed: [],
    pending: [],
  };
  [...items]
    .sort((a, b) => Date.parse(b.sessionEndAt) - Date.parse(a.sessionEndAt))
    .forEach((item) => {
      const row = adminRow(item, billing);
      const needsSomebody =
        row.awaitingConfirmation ||
        row.staff?.state === 'waiting' ||
        row.staff?.state === 'reported';
      rows[needsSomebody ? 'pending' : 'completed'].push(row);
    });
  return rows;
}
