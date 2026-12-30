import { Logger } from '@nestjs/common';
import { SessionAttendanceService } from './session-attendance.service';
import {
  requireOrgPermissionOn,
  requireOrgPermissionScope,
} from '@iconicedu/api/lib/auth/team-access';

jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  requireOrgPermissionOn: jest.fn(),
  requireOrgPermissionScope: jest.fn(),
}));

const APPROVER = ['classrooms.attendance', 'classrooms.approve_attendance'];
const ATTENDANCE = ['classrooms.attendance'];
const signIn = (permissions: string[]) =>
  jest
    .mocked(requireOrgPermissionOn)
    .mockResolvedValue({ accountId: 'staff', permissions } as never);

const START = '2026-12-01T10:00:00.000Z';
const session = { scheduleId: 'schedule', occurrenceKey: START };

function setup({
  students = ['a'],
  confirmedCount = 2,
  decided = 0,
  found = true,
  waiting = false,
  decidedAt = null as Date | null,
  reportedAt = null as Date | null,
  shortened = 0,
} = {}) {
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
    decideAttendance: jest.fn(async (_actor: string, _org: string, id: string) => {
      order.push('decide');
      return { changeId: `resolution-${id}` };
    }),
  };
  const propose = jest.fn(async (_: { data: object }) => {
    order.push('propose');
  });
  let reads = 0;
  const decide = jest.fn(async (_: { data: object }) => ({ id: 'decision' }));
  const service = new SessionAttendanceService(
    {
      classSessionCompletion: {
        findFirst: jest.fn(async ({ where }: { where: { status?: string } }) =>
          where.status === 'disputed'
            ? reportedAt && { disputedAt: reportedAt }
            : found
              ? { sessionEndAt: new Date('2026-12-01T11:00:00Z') }
              : null,
        ),
        count: jest.fn(async () => shortened),
        findMany: jest.fn(async () => {
          reads += 1;
          return [
            { id: 'tutor', updatedAt: new Date(reads), status: 'pending' },
            { id: 'parent', updatedAt: new Date(0), status: 'confirmed' },
          ];
        }),
      },
      sessionAttendanceDecision: { create: decide },
      lessonBillingResolution: {
        count: jest.fn(async () => decided),
        findFirst: jest.fn(async () => decidedAt && { createdAt: decidedAt }),
      },
      sessionAttendanceProposal: { create: propose },
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) =>
        strings.join('').includes('session_attendance_proposals')
          ? waiting
            ? [{ occurrenceKey: new Date(START), recordedAt: new Date(START) }]
            : []
          : students.map((enrollmentId) => ({ enrollmentId })),
      ),
    } as never,
    completions as never,
    lessons as never,
  );
  const record = (input: object) =>
    service.record('user', 'org', { ...session, outcome: 'completed', ...input });
  return { service, record, order, completions, lessons, propose, decide };
}

const decided = (id: string, correction: string, minutes?: number, reason?: string) => [
  'staff',
  'org',
  id,
  { occurrenceKey: START, correction, verifiedMinutes: minutes, reason },
  'schedule',
];

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-05T00:00:00Z') });
  jest.mocked(requireOrgPermissionOn).mockReset();
  signIn(APPROVER);
});
afterEach(() => jest.useRealTimers());

describe('recording what happened at a session', () => {
  it('needs classrooms.attendance on the class before it reads or writes anything', async () => {
    jest.mocked(requireOrgPermissionOn).mockRejectedValue(new Error('no'));
    const { record, order } = setup();
    await expect(record({})).rejects.toThrow('no');
    expect(requireOrgPermissionOn).toHaveBeenCalledWith(
      'user',
      'org',
      'classrooms.attendance',
      { scheduleId: 'schedule' },
    );
    expect(order).toEqual([]);
  });

  it('keeps what a decision changed, so it can be undone', async () => {
    const { record, decide } = setup({ students: ['a', 'b'] });
    await expect(
      record({ outcome: 'tutor_absent', reason: 'Never joined' }),
    ).resolves.toEqual({ undoable: false, waitingForBilling: false, undoId: 'decision' });
    expect(decide.mock.calls[0]![0].data).toMatchObject({
      resolutionIds: ['resolution-a', 'resolution-b'],
      completions: [{ id: 'tutor', before: { status: 'pending' } }],
      decidedByAccountId: 'staff',
    });
  });

  it('still reports a saved decision when it cannot be kept for undoing', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { record, decide } = setup();
    decide.mockRejectedValue(new Error('down'));
    await expect(
      record({ outcome: 'tutor_absent', reason: 'Never joined' }),
    ).resolves.toEqual({ undoable: false, waitingForBilling: false, undoId: null });
  });

  it('only confirms a full lesson, which billing charges and staff can undo', async () => {
    const { record, order, completions } = setup();
    await expect(record({})).resolves.toEqual({
      undoable: true,
      waitingForBilling: false,
      undoId: null,
    });
    expect(order).toEqual(['confirm']);
    expect(completions.adminConfirm).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({ ...session, orgId: 'org', verifiedMinutes: 60 }),
    );
  });

  it.each([
    ['an earlier decision would outrank the confirmation', { decided: 1 }],
    ['everybody had already confirmed', { confirmedCount: 0 }],
    ['attendance staff had said something else', { waiting: true }],
  ])('also decides the charge when %s', async (_, state) => {
    const { record, lessons } = setup(state);
    await expect(record({ verifiedMinutes: 40, reason: 'Left early' })).resolves.toEqual({
      undoable: false,
      waitingForBilling: false,
      undoId: 'decision',
    });
    expect(lessons.decideAttendance).toHaveBeenCalledWith(
      ...decided('a', 'completed', 40, 'Left early'),
    );
  });

  it('decides each student of a group lesson one of them missed', async () => {
    const { record, lessons } = setup({ students: ['a', 'b'] });
    await record({ absentEnrollmentIds: ['b'], reason: 'Ill' });
    expect(lessons.decideAttendance.mock.calls).toEqual([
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

describe('attendance staff who do not decide charges (ADR-044)', () => {
  beforeEach(() => signIn(ATTENDANCE));
  const saved = { undoable: false, waitingForBilling: true, undoId: null };

  it('confirm a full lesson as always', async () => {
    const { record, order } = setup();
    await expect(record({})).resolves.toEqual({
      undoable: true,
      waitingForBilling: false,
      undoId: null,
    });
    expect(order).toEqual(['confirm']);
  });

  it.each([
    ['an absence', { outcome: 'no_show', reason: 'Nobody came' }, null, []],
    ['a short lesson', { verifiedMinutes: 40, reason: 'Left early' }, 40, []],
    ['one of a group away', { absentEnrollmentIds: ['b'], reason: 'Ill' }, null, ['b']],
  ])('hand over %s and charge nobody', async (_, input, verifiedMinutes, absent) => {
    const { record, order, propose } = setup({ students: ['a', 'b'] });
    await expect(record(input)).resolves.toEqual(saved);
    expect(order).toEqual(['propose']);
    expect(propose.mock.calls[0]![0].data).toMatchObject({
      verifiedMinutes,
      absentEnrollmentIds: absent,
      withdrawn: false,
      proposedByAccountId: 'staff',
    });
  });

  it('take an absence back when the lesson took place after all', async () => {
    const { record, order, propose } = setup({ waiting: true });
    await expect(record({})).resolves.toEqual({
      undoable: false,
      waitingForBilling: false,
      undoId: null,
    });
    expect(order).toEqual(['propose', 'confirm']);
    expect(propose.mock.calls[0]![0].data).toMatchObject({ withdrawn: true });
  });

  it('cannot change what was decided', async () => {
    const { record, order } = setup({ decidedAt: new Date('2026-12-02T00:00:00Z') });
    await expect(record({})).rejects.toThrow('already decided');
    expect(order).toEqual([]);
  });

  it.each([
    [
      'a problem reported since the decision',
      {
        decidedAt: new Date('2026-12-02T00:00:00Z'),
        reportedAt: new Date('2026-12-03T00:00:00Z'),
      },
    ],
    ['a shorter length confirmed before', { shortened: 1 }],
  ])('hand over even a full lesson after %s', async (_, state) => {
    const { record, order } = setup(state);
    await expect(record({})).resolves.toEqual(saved);
    expect(order).toEqual(['propose']);
  });

  it('leave a session older than three months to approvers', async () => {
    jest.setSystemTime(new Date('2027-04-01T00:00:00Z'));
    const { record, order } = setup();
    await expect(record({})).rejects.toThrow('needs Approve attendance');
    expect(order).toEqual([]);
    signIn(APPROVER);
    await expect(record({})).resolves.toMatchObject({ undoable: true });
  });

  it('cannot decide with billing permissions alone', async () => {
    signIn(['classrooms.attendance', 'billing.view', 'billing.operate']);
    const { record, order } = setup();
    await expect(record({ outcome: 'no_show', reason: 'Never joined' })).resolves.toEqual(
      saved,
    );
    expect(order).toEqual(['propose']);
  });

  it('see only the classes their teams look after', async () => {
    jest.mocked(requireOrgPermissionScope).mockResolvedValue({
      access: { permissions: [] },
      scope: { all: false, ids: ['class-1'] },
    } as never);
    const { service } = setup();
    await expect(
      service.billing('user', 'org', { classroomId: 'class-2' }),
    ).resolves.toEqual({
      studentsBySchedule: {},
      decisions: [],
      proposals: [],
      canDecide: false,
    });
  });
});
