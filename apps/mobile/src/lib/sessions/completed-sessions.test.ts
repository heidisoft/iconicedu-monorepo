import type {
  AdminSessionCompletionVM,
  SessionAttendanceBillingVM,
  SessionCompletionVM,
} from '@iconicedu/shared-types';
import { adminRowsByTab, fromProfileCompletion, monthRange } from './completed-sessions';

function completion(overrides: Partial<SessionCompletionVM> = {}): SessionCompletionVM {
  return {
    id: 'completion-1',
    orgId: 'org-1',
    scheduleId: 'schedule-1',
    occurrenceKey: '2026-11-03T15:00:00.000Z',
    profileId: 'profile-1',
    role: 'student' as SessionCompletionVM['role'],
    status: 'confirmed',
    rescheduleRequested: false,
    sessionTitle: 'Algebra',
    studentName: 'Sam',
    sessionEndAt: '2026-11-03T16:00:00.000Z',
    expiresAt: '2026-11-06T16:00:00.000Z',
    ...overrides,
  };
}

function adminItem(
  id: string,
  completionMethod: AdminSessionCompletionVM['completionMethod'],
  sessionEndAt: string,
): AdminSessionCompletionVM {
  return {
    id,
    orgId: 'org-1',
    scheduleId: 'schedule-1',
    occurrenceKey: sessionEndAt,
    sessionEndAt,
    sessionTitle: null,
    learningSpaceTitle: 'Geometry',
    studentNames: ['Ava', 'Ben'],
    completedAt: sessionEndAt,
    completionMethod,
    confirmedBy: [],
    guardians: [],
    averageRating: 4.5,
    reports: [],
  };
}

describe('monthRange', () => {
  const now = new Date(2026, 10, 27, 12, 0, 0); // 27 Nov 2026, local time

  it('spans the current local month for offset 0', () => {
    const range = monthRange(0, now);
    expect(range.monthKey).toBe('2026-11');
    expect(range.start).toBe(new Date(2026, 10, 1).toISOString());
    expect(range.end).toBe(new Date(2026, 11, 1).toISOString());
  });

  it('crosses year boundaries for negative offsets', () => {
    const range = monthRange(-11, now);
    expect(range.monthKey).toBe('2025-12');
    expect(range.end).toBe(new Date(2026, 0, 1).toISOString());
  });
});

describe('fromProfileCompletion', () => {
  it('labels a self-confirmed row and only lets it be rated when unrated', () => {
    expect(
      fromProfileCompletion(completion({ rating: 5, confirmedBy: 'self' })),
    ).toMatchObject({
      title: 'Algebra',
      subtitle: 'Sam',
      statusLabel: 'Confirmed',
      awaitingConfirmation: false,
      rating: 5,
      confirmedBy: 'self',
      reportable: false,
      ratable: false,
    });
    expect(fromProfileCompletion(completion({ confirmedBy: 'self' })).ratable).toBe(true);
  });

  it('lets staff-marked and auto-confirmed rows be reported until they are', () => {
    const staff = fromProfileCompletion(completion({ confirmedBy: 'staff' }));
    expect(staff).toMatchObject({
      statusLabel: 'Marked by staff',
      reportable: true,
      ratable: true,
      reportCount: 0,
    });

    const auto = fromProfileCompletion(
      completion({ status: 'auto_confirmed', confirmedBy: 'system' }),
    );
    expect(auto).toMatchObject({ statusLabel: 'Auto-confirmed', reportable: true });

    const reported = fromProfileCompletion(
      completion({
        confirmedBy: 'staff',
        report: {
          category: 'did_not_happen',
          reason: null,
          reportedAt: '2026-11-04T10:00:00.000Z',
        },
      }),
    );
    expect(reported).toMatchObject({ reportable: false, reportCount: 1 });
  });

  it('falls back to the status when an older API omits confirmedBy', () => {
    expect(fromProfileCompletion(completion({ status: 'auto_confirmed' }))).toMatchObject(
      {
        confirmedBy: 'system',
        statusLabel: 'Auto-confirmed',
      },
    );
    expect(fromProfileCompletion(completion()).confirmedBy).toBe('self');
  });

  it('keeps the completion on pending rows so the confirm tile can render', () => {
    const pending = completion({ status: 'pending', sessionTitle: '  ' });
    const row = fromProfileCompletion(pending);
    expect(row.title).toBe('Session');
    expect(row.awaitingConfirmation).toBe(true);
    expect(row.completion).toBe(pending);
    expect(row).toMatchObject({ confirmedBy: null, reportable: false, ratable: false });
  });
});

describe('adminRowsByTab', () => {
  const items = [
    adminItem('a', 'confirmed', '2026-11-01T10:00:00.000Z'),
    adminItem('b', 'mixed', '2026-11-05T10:00:00.000Z'),
    adminItem('c', 'pending', '2026-11-04T10:00:00.000Z'),
    adminItem('d', 'disputed', '2026-11-03T10:00:00.000Z'),
    adminItem('e', 'auto_confirmed', '2026-11-02T10:00:00.000Z'),
  ];

  it('puts confirmed, auto-confirmed and mixed occurrences on the Completed tab, newest first', () => {
    const rows = adminRowsByTab(items).completed;
    expect(rows.map((row) => row.id)).toEqual(['b', 'e', 'a']);
    expect(rows[0]).toMatchObject({
      title: 'Geometry',
      subtitle: 'Ava, Ben',
      statusLabel: 'Confirmed',
      rating: 4.5,
      completion: null,
    });
    expect(rows[1].statusLabel).toBe('Auto-confirmed');
  });

  it('counts reports on admin rows but never offers rating or reporting', () => {
    const reported = adminItem('r', 'confirmed', '2026-11-06T10:00:00.000Z');
    reported.reports = [
      {
        profileId: 'p1',
        displayName: 'Ava',
        role: 'child' as AdminSessionCompletionVM['confirmedBy'][number]['role'],
        category: 'did_not_happen',
        reason: null,
        reportedAt: '2026-11-07T10:00:00.000Z',
      },
    ];
    expect(adminRowsByTab([reported]).completed[0]).toMatchObject({
      reportCount: 1,
      reportable: false,
      ratable: false,
    });
  });

  it('puts unanswered and reported occurrences on the second tab', () => {
    const rows = adminRowsByTab(items).pending;
    expect(rows.map((row) => row.id)).toEqual(['c', 'd']);
    expect(rows[0].awaitingConfirmation).toBe(true);
    expect(rows[1].statusLabel).toBe('Problem reported');
  });

  it('offers nothing until it knows who is billed', () => {
    const [row] = adminRowsByTab(items).pending;
    expect(row.staff).toMatchObject({ action: null, canReportProblem: false });
  });
});

describe('what staff can do about a session', () => {
  const AT = '2026-12-08T15:00:00.000Z';
  const person = (status: string, disputeDetails: { disputedAt: string } | null = null) =>
    ({
      profileId: 'p1',
      displayName: 'Dana',
      role: 'guardian',
      status,
      disputeDetails: disputeDetails && {
        category: 'student_absent',
        reason: 'Was ill',
        rescheduleRequested: false,
        ...disputeDetails,
      },
    }) as NonNullable<AdminSessionCompletionVM['participants']>[number];
  const item = (
    method: AdminSessionCompletionVM['completionMethod'],
    ...participants: NonNullable<AdminSessionCompletionVM['participants']>
  ) => ({
    ...adminItem('x', method, '2026-12-08T16:00:00.000Z'),
    occurrenceKey: AT,
    participants,
  });
  const billing = (
    overrides: Partial<SessionAttendanceBillingVM> = {},
  ): SessionAttendanceBillingVM => ({
    studentsBySchedule: {
      'schedule-1': [
        {
          enrollmentId: 'e1',
          learnerName: 'Ava',
          billingStartDate: '2026-12-01',
          noShowBillable: true,
        },
      ],
    },
    decisions: [],
    proposals: [],
    canDecide: true,
    ...overrides,
  });
  const decided = {
    enrollmentId: 'e1',
    scheduleId: 'schedule-1',
    occurrenceKey: AT,
    decision: 'student_absent' as const,
    verifiedMinutes: null,
    reason: 'The tutor waited',
    recordedAt: '2026-12-08T18:00:00.000Z',
  };
  const waiting = {
    scheduleId: 'schedule-1',
    occurrenceKey: AT,
    outcome: 'no_show' as const,
    absentEnrollmentIds: [],
    verifiedMinutes: null,
    reason: 'The tutor waited',
    recordedByName: 'Sam',
    recordedAt: AT,
  };

  it('records attendance for a billed session, or reports a problem', () => {
    const [row] = adminRowsByTab([item('pending', person('pending'))], billing()).pending;
    expect(row.staff).toMatchObject({
      action: { kind: 'attendance', label: 'Record attendance' },
      canReportProblem: true,
      scheduledMinutes: 60,
      settled: false,
    });
  });

  it('confirms a session nobody is billed for', () => {
    const none = billing({ studentsBySchedule: {} });
    const [open] = adminRowsByTab([item('pending', person('pending'))], none).pending;
    expect(open.staff?.action).toEqual({ kind: 'confirm', label: 'Confirm' });
    const [done] = adminRowsByTab(
      [item('confirmed', person('confirmed'))],
      none,
    ).completed;
    expect(done.staff?.action).toBeNull();
  });

  it('asks an approver to review what waits, and lets the recorder change it', () => {
    const rows = (canDecide: boolean) =>
      adminRowsByTab(
        [item('disputed', person('disputed', { disputedAt: AT }))],
        billing({ proposals: [waiting], canDecide }),
      ).pending;
    expect(rows(true)[0]).toMatchObject({
      statusLabel: 'Waiting for approval',
      staff: {
        lines: ['Student did not attend'],
        note: 'Sam: The tutor waited',
        action: { label: 'Review' },
        canReportProblem: false,
      },
    });
    expect(rows(false)[0].staff?.action?.label).toBe('Change');
  });

  it('shows the decision to everyone but lets only approvers change it', () => {
    const rows = (canDecide: boolean) =>
      adminRowsByTab(
        [item('disputed', person('disputed', { disputedAt: AT }))],
        billing({ decisions: [decided], canDecide }),
      ).completed;
    expect(rows(true)[0]).toMatchObject({
      statusLabel: 'Recorded',
      staff: { settled: true, action: { label: 'Change' } },
    });
    expect(rows(false)[0].staff).toMatchObject({
      lines: ['Student did not attend'],
      note: 'The tutor waited',
      action: null,
    });
  });

  it('opens it again for a report made after the decision', () => {
    const [row] = adminRowsByTab(
      [item('disputed', person('disputed', { disputedAt: '2026-12-08T19:00:00.000Z' }))],
      billing({ decisions: [decided], canDecide: false }),
    ).pending;
    expect(row).toMatchObject({
      statusLabel: 'Problem reported',
      staff: {
        lines: ['Dana (Parent): Student absent. Was ill'],
        note: 'Not charged until staff settle it.',
        action: { label: 'Record attendance' },
      },
    });
  });
});
