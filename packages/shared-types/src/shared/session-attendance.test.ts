import { describe, expect, it } from 'vitest';
import type {
  SessionAttendanceBillingVM,
  SessionAttendanceDecisionVM,
} from '../vm/lesson-changes';
import type { AdminSessionCompletionVM } from '../vm/session-completion';
import {
  attendanceActionLabel,
  attendanceDecisionLines,
  attendanceFormStart,
  attendanceOptions,
  attendanceProposalSummary,
  hasOpenReport,
  sessionBillingOf,
} from './session-attendance';

const KEY = '2026-12-08T15:00:00.000Z';
const student = (enrollmentId: string, learnerName: string, noShowBillable = true) => ({
  enrollmentId,
  learnerName,
  billingStartDate: '2026-12-01',
  noShowBillable,
});
const decision = (
  enrollmentId: string,
  value: SessionAttendanceDecisionVM['decision'],
): SessionAttendanceDecisionVM => ({
  enrollmentId,
  scheduleId: 's1',
  occurrenceKey: '2026-12-08T15:00:00Z',
  decision: value,
  verifiedMinutes: null,
  reason: 'Told by the tutor',
  recordedAt: '2026-12-08T18:00:00.000Z',
});
const proposal = {
  scheduleId: 's1',
  occurrenceKey: KEY,
  outcome: 'completed' as const,
  absentEnrollmentIds: ['e2'],
  verifiedMinutes: 30,
  reason: 'Ended early',
  recordedByName: 'Sam',
  recordedAt: KEY,
};
const billing = (
  overrides: Partial<SessionAttendanceBillingVM> = {},
): SessionAttendanceBillingVM => ({
  studentsBySchedule: { s1: [student('e1', 'Ava'), student('e2', 'Ben', false)] },
  decisions: [],
  proposals: [],
  canDecide: true,
  ...overrides,
});
const session = { scheduleId: 's1', occurrenceKey: KEY };

describe('session attendance', () => {
  it('finds who is billed, whatever the date format, and nobody before billing starts', () => {
    const found = sessionBillingOf(
      session,
      billing({
        decisions: [decision('e1', 'delivered'), decision('other', 'delivered')],
      }),
    );
    expect(found?.students).toHaveLength(2);
    expect(found?.decisions.map((item) => item.enrollmentId)).toEqual(['e1']);
    expect(
      sessionBillingOf({ ...session, occurrenceKey: '2026-11-01T15:00:00Z' }, billing()),
    ).toBeNull();
    expect(sessionBillingOf(session, undefined)).toBeNull();
  });

  it('opens a report again only when it is newer than the decision', () => {
    const row = (disputedAt: string) =>
      ({
        participants: [{ status: 'disputed', disputeDetails: { disputedAt } }],
      }) as unknown as AdminSessionCompletionVM;
    const decided = [decision('e1', 'student_absent')];
    expect(hasOpenReport(row('2026-12-08T17:00:00Z'), [])).toBe(true);
    expect(hasOpenReport(row('2026-12-08T17:00:00Z'), decided)).toBe(false);
    expect(hasOpenReport(row('2026-12-08T19:00:00Z'), decided)).toBe(true);
  });

  it('puts what was recorded in words', () => {
    const { students } = sessionBillingOf(session, billing())!;
    expect(
      attendanceDecisionLines({
        students,
        decisions: [decision('e1', 'delivered'), decision('e2', 'student_absent')],
      }),
    ).toEqual(['Lesson took place: Ava', 'Student did not attend: Ben']);
    expect(attendanceProposalSummary(proposal, students)).toBe(
      'Lesson took place for 30 minutes · Ben missed it',
    );
  });

  it('starts the form from the proposal, then the decision, then a full lesson', () => {
    const decisions = [decision('e1', 'delivered'), decision('e2', 'student_absent')];
    expect(attendanceFormStart({ decisions, proposal }, 60)).toEqual({
      outcome: 'completed',
      absent: ['e2'],
      minutes: '30',
      reason: 'Ended early',
    });
    expect(attendanceFormStart({ decisions, proposal: null }, 60)).toMatchObject({
      outcome: 'completed',
      absent: ['e2'],
      minutes: '60',
      reason: '',
    });
    expect(
      attendanceFormStart(
        { decisions: [decision('e1', 'teacher_absent')], proposal: null },
        60,
      ).outcome,
    ).toBe('tutor_absent');
    expect(attendanceFormStart({ decisions: [], proposal: null }, 60, 45).minutes).toBe(
      '45',
    );
  });

  it('says what each answer does to the charge, only to those who decide it', () => {
    const { students } = sessionBillingOf(session, billing())!;
    const effect = (canDecide: boolean) =>
      attendanceOptions({ students, canDecide }).find((item) => item.value === 'no_show')!
        .effect;
    expect(effect(true)).toBe(
      'Some families are charged, by the rules of their booking.',
    );
    expect(effect(false)).toContain('Whoever approves it decides');
  });

  it('names the button after what is next', () => {
    expect(attendanceActionLabel({ proposal, canDecide: true }, false)).toBe('Review');
    expect(attendanceActionLabel({ proposal, canDecide: false }, false)).toBe('Change');
    expect(attendanceActionLabel({ proposal: null, canDecide: true }, true)).toBe(
      'Change',
    );
    expect(attendanceActionLabel({ proposal: null, canDecide: true }, false)).toBe(
      'Record attendance',
    );
  });
});
