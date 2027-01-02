import { ForbiddenException, Logger } from '@nestjs/common';
import { ORG_PERMISSION_KEYS, type OrgPermissionKey } from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { StaffHomeService } from './staff-home.service';

jest.mock('@iconicedu/api/lib/auth/org-access', () => ({ loadOrgAccess: jest.fn() }));
const ORG = '11111111-1111-4111-8111-111111111111';

/** Answers each count by the table it reads. */
function build(
  counts: {
    disputed?: number;
    toDecide?: number;
    unconfirmed?: number;
    invited?: number;
    needLead?: number;
    classrooms?: number;
    students?: number;
    tutors?: number;
    rates?: number;
    exceptions?: number;
    subjects?: string[][];
  } = {},
) {
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    if (sql.includes(') unanswered')) return [{ count: counts.unconfirmed ?? 0 }];
    if (sql.includes('session_attendance_proposals'))
      return [{ count: counts.toDecide ?? 0 }];
    if (sql.includes('class_session_completions'))
      return [{ count: counts.disputed ?? 0 }];
    if (sql.includes('staff_assignments')) return [{ count: counts.needLead ?? 0 }];
    if (sql.includes('learning_spaces')) return [{ count: counts.classrooms ?? 0 }];
    if (sql.includes('public.profiles'))
      return [{ students: counts.students ?? 0, tutors: counts.tutors ?? 0 }];
    return [{ count: counts.invited ?? 0 }];
  });
  const rateCount = jest.fn(async () => counts.rates ?? 0);
  const exceptionQueue = jest.fn(async () => ({
    exceptions: Array.from({ length: counts.exceptions ?? 0 }, () => ({})),
    counts: {},
  }));
  const overview = jest.fn(async () => ({
    subjects: (counts.subjects ?? []).map((missing) => ({ missing })),
  }));
  const service = new StaffHomeService(
    { $queryRaw: queryRaw, tutoringPricingSetting: { count: rateCount } } as never,
    { exceptionQueue } as never,
    { overview } as never,
  );
  return { service, queryRaw, rateCount, exceptionQueue, overview };
}

function signIn(permissions: readonly OrgPermissionKey[], roles = ['staff']) {
  jest.mocked(loadOrgAccess).mockResolvedValue({ roles, permissions } as never);
}

describe('StaffHomeService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('counts families needing a lead, for people who can assign one', async () => {
    const { service } = build({ needLead: 4 });
    signIn(['users.view', 'staff.assign']);
    expect((await service.get('auth-1', ORG)).attention).toEqual([
      { kind: 'families_need_lead', count: 4 },
    ]);
    signIn(['users.view']);
    expect((await service.get('auth-1', ORG)).attention).toEqual([]);
  });

  it('lists what is waiting in order and leaves out what is clear', async () => {
    signIn(ORG_PERMISSION_KEYS, ['owner']);
    const { service } = build({
      disputed: 2,
      toDecide: 4,
      unconfirmed: 5,
      invited: 3,
      classrooms: 7,
      students: 5,
      tutors: 2,
      exceptions: 1,
      subjects: [['tutor'], [], ['default_rate']],
    });
    await expect(service.get('auth-1', ORG)).resolves.toEqual({
      activeClassrooms: 7,
      people: { students: 5, tutors: 2 },
      attention: [
        { kind: 'disputed_sessions', count: 2 },
        { kind: 'attendance_to_decide', count: 4 },
        { kind: 'unconfirmed_sessions', count: 5 },
        { kind: 'billing_exceptions', count: 1 },
        { kind: 'invited_people', count: 3 },
        { kind: 'subjects_not_bookable', count: 2 },
      ],
      attentionIncomplete: false,
    });
  });

  it('neither counts nor returns what the person may not see', async () => {
    signIn(['classrooms.view', 'settings.subjects']);
    const { service, queryRaw, rateCount, exceptionQueue, overview } = build({
      disputed: 2,
      invited: 3,
      classrooms: 7,
      rates: 4,
      exceptions: 1,
      subjects: [['tutor']],
    });
    await expect(service.get('auth-1', ORG)).resolves.toEqual({
      activeClassrooms: 7,
      people: null,
      attention: [],
      attentionIncomplete: false,
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(rateCount).not.toHaveBeenCalled();
    expect(exceptionQueue).not.toHaveBeenCalled();
    expect(overview).not.toHaveBeenCalled();
  });

  it('keeps the other counts and says so when one fails', async () => {
    signIn(ORG_PERMISSION_KEYS, ['owner']);
    const { service, exceptionQueue } = build({ disputed: 1 });
    exceptionQueue.mockRejectedValue(new Error('queue down'));
    await expect(service.get('auth-1', ORG)).resolves.toMatchObject({
      attention: [{ kind: 'disputed_sessions', count: 1 }],
      attentionIncomplete: true,
    });
  });

  it('refuses parents, students and tutors', async () => {
    signIn([], ['educator', 'guardian']);
    const { service, queryRaw } = build();
    await expect(service.get('auth-1', ORG)).rejects.toThrow(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
