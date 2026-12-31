import type {
  AttendanceCorrection,
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
  SessionAttendanceProposalVM,
  SessionBilledStudentVM,
} from '../vm/lesson-changes';
import type {
  AdminSessionCompletionParticipantVM,
  AdminSessionCompletionVM,
} from '../vm/session-completion';

/**
 * How staff read and record attendance on web and mobile (ADR-044): the same rules and the
 * same words on both. The API checks everything again.
 */

const DAY_MS = 86_400_000;

/** How long staff can undo what they recorded; the API's own window. */
export const ATTENDANCE_UNDO_MS = 60_000;

export const ATTENDANCE_DECISION_LABEL: Record<
  SessionAttendanceDecisionVM['decision'],
  string
> = {
  delivered: 'Lesson took place',
  student_absent: 'Student did not attend',
  teacher_absent: 'Tutor did not attend',
  did_not_happen: 'Lesson did not happen',
  not_billable: 'Not charged',
};

const OUTCOME_LABEL: Record<AttendanceCorrection, string> = {
  completed: 'Lesson took place',
  no_show: 'Student did not attend',
  tutor_absent: 'Tutor did not attend',
  did_not_happen: 'Lesson did not happen',
};

export type SessionBilling = {
  students: SessionBilledStudentVM[];
  decisions: SessionAttendanceDecisionVM[];
  /** What attendance staff said, still waiting for approval. */
  proposal: SessionAttendanceProposalVM | null;
  /** Whether this person decides charges, or hands absences and short lessons over. */
  canDecide: boolean;
};

/** The session's billed students and what staff decided; null when nobody is billed for it. */
export function sessionBillingOf(
  row: Pick<AdminSessionCompletionVM, 'scheduleId' | 'occurrenceKey'>,
  billing: SessionAttendanceBillingVM | null | undefined,
): SessionBilling | null {
  if (!billing) return null;
  const start = Date.parse(row.occurrenceKey);
  // A day's margin: billing starts on a date in the class's own time zone.
  const students = (billing.studentsBySchedule[row.scheduleId] ?? []).filter(
    (student) => Date.parse(student.billingStartDate) - DAY_MS <= start,
  );
  if (!students.length) return null;
  const ids = new Set(students.map((student) => student.enrollmentId));
  return {
    students,
    decisions: billing.decisions.filter(
      (item) =>
        item.scheduleId === row.scheduleId &&
        Date.parse(item.occurrenceKey) === start &&
        ids.has(item.enrollmentId),
    ),
    proposal:
      billing.proposals.find(
        (item) =>
          item.scheduleId === row.scheduleId && Date.parse(item.occurrenceKey) === start,
      ) ?? null,
    canDecide: billing.canDecide,
  };
}

/** The tutor and parents of a session. Falls back for an API older than `participants`. */
export function getCompletionParticipants(
  row: AdminSessionCompletionVM,
): AdminSessionCompletionParticipantVM[] {
  if (row.participants) return row.participants;
  const people = new Map<string, AdminSessionCompletionParticipantVM>();
  (row.guardians ?? []).forEach((person) => {
    people.set(`guardian|${person.profileId}`, {
      ...person,
      role: 'guardian',
      status: 'pending',
      rating: null,
    });
  });
  row.confirmedBy.forEach((actor) => {
    if (actor.role !== 'educator' && actor.role !== 'guardian') return;
    people.set(`${actor.role}|${actor.profileId}`, {
      ...actor,
      role: actor.role,
      rating: null,
    });
  });
  return [...people.values()];
}

/** Whether somebody reported a problem that staff have not settled since. */
export function hasOpenReport(
  row: AdminSessionCompletionVM,
  decisions: SessionAttendanceDecisionVM[],
) {
  const decidedAt = Math.max(0, ...decisions.map((item) => Date.parse(item.recordedAt)));
  return getCompletionParticipants(row).some(
    (person) =>
      person.status === 'disputed' &&
      (!decidedAt ||
        (person.disputeDetails != null &&
          Date.parse(person.disputeDetails.disputedAt) >= decidedAt)),
  );
}

/** What staff decided, in a line per different outcome, naming students in a group class. */
export function attendanceDecisionLines({
  students,
  decisions,
}: Pick<SessionBilling, 'students' | 'decisions'>): string[] {
  const names = new Map(students.map((item) => [item.enrollmentId, item.learnerName]));
  const byDecision = new Map<string, SessionAttendanceDecisionVM[]>();
  for (const item of decisions)
    byDecision.set(item.decision, [...(byDecision.get(item.decision) ?? []), item]);
  return [...byDecision.values()].map(
    (items) =>
      ATTENDANCE_DECISION_LABEL[items[0]!.decision] +
      (students.length > 1
        ? `: ${items.map((item) => names.get(item.enrollmentId)).join(', ')}`
        : ''),
  );
}

/** What attendance staff recorded, in words. */
export function attendanceProposalSummary(
  { outcome, verifiedMinutes, absentEnrollmentIds }: SessionAttendanceProposalVM,
  students: SessionBilledStudentVM[],
) {
  const missed = students
    .filter((student) => absentEnrollmentIds.includes(student.enrollmentId))
    .map((student) => student.learnerName);
  return [
    verifiedMinutes === null
      ? OUTCOME_LABEL[outcome]
      : `Lesson took place for ${verifiedMinutes} minutes`,
    ...(missed.length ? [`${missed.join(', ')} missed it`] : []),
  ].join(' · ');
}

/** The button that opens the form. */
export function attendanceActionLabel(
  { proposal, canDecide }: Pick<SessionBilling, 'proposal' | 'canDecide'>,
  settled: boolean,
) {
  if (proposal && canDecide) return 'Review';
  return settled || proposal ? 'Change' : 'Record attendance';
}

export type AttendanceForm = {
  outcome: AttendanceCorrection;
  /** Enrollments of the students who missed a group class that took place. */
  absent: string[];
  minutes: string;
  reason: string;
};

/**
 * What the form opens with: what waits for approval, else what is recorded now, so a
 * correction changes only what is wrong.
 */
export function attendanceFormStart(
  { decisions, proposal }: Pick<SessionBilling, 'decisions' | 'proposal'>,
  scheduledMinutes: number,
  verifiedMinutes?: number | null,
): AttendanceForm {
  if (proposal)
    return {
      outcome: proposal.outcome,
      absent: proposal.absentEnrollmentIds,
      minutes: String(proposal.verifiedMinutes ?? scheduledMinutes),
      reason: proposal.reason,
    };
  const delivered = decisions.find((item) => item.decision === 'delivered');
  const first = decisions[0]?.decision;
  return {
    outcome:
      delivered || !first
        ? 'completed'
        : first === 'teacher_absent'
          ? 'tutor_absent'
          : first === 'student_absent'
            ? 'no_show'
            : 'did_not_happen',
    absent: delivered
      ? decisions
          .filter((item) => item.decision === 'student_absent')
          .map((item) => item.enrollmentId)
      : [],
    minutes: String(delivered?.verifiedMinutes ?? verifiedMinutes ?? scheduledMinutes),
    reason: '',
  };
}

function noShowEffect(students: SessionBilledStudentVM[]) {
  const charged = students.filter((student) => student.noShowBillable).length;
  if (charged === students.length) return 'The family is charged for the full lesson.';
  if (!charged) return 'The family isn’t charged.';
  return 'Some families are charged, by the rules of their booking.';
}

/** The four answers and what each does, for someone who decides charges or hands them over. */
export function attendanceOptions({
  students,
  canDecide,
}: Pick<SessionBilling, 'students' | 'canDecide'>): Array<{
  value: AttendanceCorrection;
  label: string;
  effect: string;
}> {
  const effectOf = (decided: string) =>
    canDecide ? decided : 'Whoever approves it decides whether the family is charged.';
  return [
    {
      value: 'completed',
      label: 'The lesson took place',
      effect: canDecide
        ? 'The family is charged for it.'
        : 'The family is charged for a full lesson.',
    },
    {
      value: 'no_show',
      label: students.length > 1 ? 'No students attended' : 'The student did not attend',
      effect: effectOf(noShowEffect(students)),
    },
    {
      value: 'tutor_absent',
      label: 'The tutor did not attend',
      effect: effectOf('The family isn’t charged.'),
    },
    {
      value: 'did_not_happen',
      label: 'The lesson did not happen',
      effect: effectOf('The family isn’t charged.'),
    },
  ];
}
