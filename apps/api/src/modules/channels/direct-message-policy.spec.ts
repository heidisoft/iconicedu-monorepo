import { DEFAULT_ORG_MEMBER_POLICIES } from '@iconicedu/shared-types';
import { mayStartDirectMessage } from './channels.service';

const mockLoadPolicies = jest.fn();
jest.mock('@iconicedu/api/lib/org/member-policies', () => ({
  loadOrgMemberPolicies: (...args: unknown[]) => mockLoadPolicies(...args),
}));

type Rules = Partial<typeof DEFAULT_ORG_MEMBER_POLICIES.messaging>;
type Client = Parameters<typeof mayStartDirectMessage>[0];
type Party = Parameters<typeof mayStartDirectMessage>[2];

const party = (id: string, kind: string): Party => ({
  id,
  account_id: `${id}-acct`,
  kind,
});
const tutor = party('tutor', 'educator');
const otherTutor = party('other-tutor', 'educator');
const student = party('kid', 'child');
const parent = party('mum', 'guardian');
const otherParent = party('neighbour', 'guardian');
const staff = party('ops', 'staff');

/** Whether `from` may write to `to`, given who a class or family connects them to. */
async function may(
  from: Party,
  to: Party,
  options: {
    connected?: string[];
    guardians?: number;
    staffRole?: boolean;
    rules?: Rules;
  } = {},
) {
  mockLoadPolicies.mockResolvedValue({
    ...DEFAULT_ORG_MEMBER_POLICIES,
    messaging: { ...DEFAULT_ORG_MEMBER_POLICIES.messaging, ...options.rules },
    updatedAt: null,
  });
  const rpc = jest.fn().mockResolvedValue({ data: options.connected ?? [], error: null });
  const client = {
    rpc,
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'is', 'in']) chain[method] = () => chain;
      chain.limit = () =>
        table === 'family_links'
          ? Promise.resolve({
              data: Array.from({ length: options.guardians ?? 1 }, () => ({ id: 'l' })),
              error: null,
            })
          : chain;
      chain.maybeSingle = async () => ({
        data:
          table === 'profiles'
            ? { account_id: from.account_id, kind: from.kind }
            : options.staffRole
              ? { id: 'role' }
              : null,
        error: null,
      });
      return chain;
    },
  };
  return mayStartDirectMessage(client as unknown as Client, 'org', from, to);
}

describe('mayStartDirectMessage', () => {
  it('lets staff message anyone', async () => {
    await expect(may(staff, parent)).resolves.toBe(true);
    await expect(may(staff, tutor)).resolves.toBe(true);
    await expect(may(staff, student)).resolves.toBe(true);
  });

  it('needs a class or family connection for everyone else', async () => {
    await expect(may(parent, otherParent)).resolves.toBe(false);
    await expect(may(parent, staff)).resolves.toBe(false);
    await expect(may(parent, staff, { connected: ['ops'] })).resolves.toBe(true);
    await expect(may(tutor, parent)).resolves.toBe(false);
    await expect(may(tutor, parent, { connected: ['mum'] })).resolves.toBe(true);
  });

  it('lets a tutor with a staff role reach colleagues, not unconnected families', async () => {
    await expect(may(tutor, staff, { staffRole: true })).resolves.toBe(true);
    await expect(may(tutor, otherTutor, { staffRole: true })).resolves.toBe(true);
    await expect(may(tutor, parent, { staffRole: true })).resolves.toBe(false);
    await expect(may(tutor, student, { staffRole: true })).resolves.toBe(false);
  });

  it('lets tutors message each other only when the organization allows it', async () => {
    const connected = ['other-tutor'];
    await expect(may(tutor, otherTutor, { connected })).resolves.toBe(true);
    await expect(
      may(tutor, otherTutor, { connected, rules: { tutorDirectMessages: false } }),
    ).resolves.toBe(false);
  });

  it('limits students to their tutors and family by default', async () => {
    const connected = ['tutor', 'mum', 'ops'];
    await expect(may(student, tutor, { connected })).resolves.toBe(true);
    await expect(may(student, parent, { connected })).resolves.toBe(true);
    await expect(may(student, staff, { connected })).resolves.toBe(false);
    await expect(may(student, otherParent, { connected })).resolves.toBe(false);
    await expect(
      may(student, staff, { connected, rules: { studentDirectMessages: 'anyone' } }),
    ).resolves.toBe(true);
    await expect(
      may(student, tutor, { connected, rules: { studentDirectMessages: 'none' } }),
    ).resolves.toBe(false);
  });

  it('needs a guardian who can see a student’s conversation with an adult', async () => {
    await expect(
      may(student, tutor, { connected: ['tutor'], guardians: 0 }),
    ).resolves.toBe(false);
    await expect(may(tutor, student, { connected: ['kid'], guardians: 0 })).resolves.toBe(
      false,
    );
    await expect(may(staff, student, { guardians: 0 })).resolves.toBe(false);
  });
});
