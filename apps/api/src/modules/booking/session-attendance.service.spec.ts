import { SessionAttendanceService } from './session-attendance.service';
import { requireBillingStaff } from '@iconicedu/api/modules/billing/require-billing-staff';

jest.mock('@iconicedu/api/modules/billing/require-billing-staff', () => ({
  requireBillingStaff: jest.fn(),
}));

const START = '2026-12-01T10:00:00.000Z';
const session = { scheduleId: 'schedule', occurrenceKey: START };

function setup({ students = ['a'], confirmedCount = 2, decided = 0, found = true } = {}) {
  const order: string[] = [];
  const completions = {
    adminConfirm: jest.fn(async () => {
      order.push('confirm');
      return { success: true, confirmedCount };
    }),
    adminDispute: jest.fn(async () => {
      order.push('dispute');
    }),
  };
  const lessons = {
    correctAttendance: jest.fn(async () => {
      order.push('decide');
    }),
  };
  const service = new SessionAttendanceService(
    {
      classSessionCompletion: {
        findFirst: jest.fn(async () =>
          found ? { sessionEndAt: new Date('2026-12-01T11:00:00Z') } : null,
        ),
      },
      lessonBillingResolution: { count: jest.fn(async () => decided) },
      $queryRaw: jest.fn(async () => students.map((enrollmentId) => ({ enrollmentId }))),
    } as never,
    completions as never,
    lessons as never,
  );
  const record = (input: object) =>
    service.record('user', 'org', { ...session, outcome: 'completed', ...input });
  return { record, order, completions, lessons };
}

const decided = (id: string, correction: string, minutes?: number, reason?: string) => [
  'user',
  'org',
  id,
  { occurrenceKey: START, correction, verifiedMinutes: minutes, reason },
  'schedule',
];

beforeEach(() => jest.mocked(requireBillingStaff).mockReset());

describe('recording what happened at a session', () => {
  it('needs billing.operate before it reads or writes anything', async () => {
    jest.mocked(requireBillingStaff).mockRejectedValue(new Error('no'));
    const { record, order } = setup();
    await expect(record({})).rejects.toThrow('no');
    expect(requireBillingStaff).toHaveBeenCalledWith('user', 'org', 'billing.operate');
    expect(order).toEqual([]);
  });

  it('only confirms a full lesson, which billing charges and staff can undo', async () => {
    const { record, order, completions } = setup();
    await expect(record({})).resolves.toEqual({ undoable: true });
    expect(order).toEqual(['confirm']);
    expect(completions.adminConfirm).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({ ...session, orgId: 'org', verifiedMinutes: 60 }),
    );
  });

  it.each([
    ['an earlier decision would outrank the confirmation', { decided: 1 }],
    ['everybody had already confirmed', { confirmedCount: 0 }],
  ])('also decides the charge when %s', async (_, state) => {
    const { record, lessons } = setup(state);
    await expect(record({ verifiedMinutes: 40, reason: 'Left early' })).resolves.toEqual({
      undoable: false,
    });
    expect(lessons.correctAttendance).toHaveBeenCalledWith(
      ...decided('a', 'completed', 40, 'Left early'),
    );
  });

  it('decides each student of a group lesson one of them missed', async () => {
    const { record, lessons } = setup({ students: ['a', 'b'] });
    await record({ absentEnrollmentIds: ['b'], reason: 'Ill' });
    expect(lessons.correctAttendance.mock.calls).toEqual([
      decided('a', 'completed', 60, 'Ill'),
      decided('b', 'no_show', undefined, 'Ill'),
    ]);
  });

  it.each([
    ['no_show', 'student_absent'],
    ['tutor_absent', 'teacher_absent'],
    ['did_not_happen', 'did_not_happen'],
  ])('settles %s quietly, before deciding the charge', async (outcome, category) => {
    const { record, order, completions } = setup();
    await record({ outcome, reason: 'Nobody came' });
    expect(order).toEqual(['dispute', 'decide']);
    expect(completions.adminDispute).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({ disputeCategory: category }),
      { settled: true },
    );
  });

  it.each([
    ['no reason', {}, { outcome: 'no_show' }, 'Give a reason'],
    ['short without a reason', {}, { verifiedMinutes: 30 }, 'Give a reason'],
    [
      'a student of another class',
      { students: ['a', 'b'] },
      { absentEnrollmentIds: ['z'], reason: 'Ill' },
      'not billed',
    ],
    [
      'everybody absent',
      {},
      { absentEnrollmentIds: ['a'], reason: 'Ill' },
      'If nobody attended',
    ],
    ['nobody billed', { students: [] }, {}, 'Nobody is billed'],
    ['an unknown session', { found: false }, {}, 'Session not found'],
  ])('writes nothing for %s', async (_, state, input, message) => {
    const { record, order } = setup(state);
    await expect(record(input)).rejects.toThrow(message);
    expect(order).toEqual([]);
  });
});
