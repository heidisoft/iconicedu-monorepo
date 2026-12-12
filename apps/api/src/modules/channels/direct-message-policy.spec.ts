import { DEFAULT_ORG_MEMBER_POLICIES } from '@iconicedu/shared-types';
import { mayStartDirectMessage } from './channels.service';

const mockLoadPolicies = jest.fn();
jest.mock('@iconicedu/api/lib/org/member-policies', () => ({
  loadOrgMemberPolicies: (...args: unknown[]) => mockLoadPolicies(...args),
}));

function withMessaging(overrides: Partial<typeof DEFAULT_ORG_MEMBER_POLICIES.messaging>) {
  mockLoadPolicies.mockResolvedValue({
    ...DEFAULT_ORG_MEMBER_POLICIES,
    messaging: { ...DEFAULT_ORG_MEMBER_POLICIES.messaging, ...overrides },
    updatedAt: null,
  });
}

/** A client whose family_links lookup returns `links`. */
function fakeSupabase(links: unknown[] = []) {
  const chain: Record<string, jest.Mock> = {};
  ['select', 'eq', 'is'].forEach((m) => (chain[m] = jest.fn(() => chain)));
  chain.limit = jest.fn().mockResolvedValue({ data: links, error: null });
  return { from: jest.fn(() => chain), chain };
}

const tutor = (id: string) => ({ id, account_id: `${id}-acct`, kind: 'educator' });
const student = { id: 'kid', account_id: 'kid-acct', kind: 'child' };
const parent = { id: 'mum', account_id: 'mum-acct', kind: 'guardian' };
const staff = { id: 'ops', account_id: 'ops-acct', kind: 'staff' };

type Client = Parameters<typeof mayStartDirectMessage>[0];

describe('mayStartDirectMessage', () => {
  beforeEach(() => {
    mockLoadPolicies.mockReset();
  });

  it('does not load the rules for staff or parents', async () => {
    const { from } = fakeSupabase();
    await expect(
      mayStartDirectMessage({ from } as unknown as Client, 'org', staff, student),
    ).resolves.toBe(true);
    await expect(
      mayStartDirectMessage({ from } as unknown as Client, 'org', parent, tutor('t1')),
    ).resolves.toBe(true);
    expect(mockLoadPolicies).not.toHaveBeenCalled();
  });

  it('lets tutors message each other only when the organization allows it', async () => {
    const client = fakeSupabase() as unknown as Client;
    withMessaging({});
    await expect(
      mayStartDirectMessage(client, 'org', tutor('a'), tutor('b')),
    ).resolves.toBe(true);
    withMessaging({ tutorDirectMessages: false });
    await expect(
      mayStartDirectMessage(client, 'org', tutor('a'), tutor('b')),
    ).resolves.toBe(false);
    // Messaging students and families is governed elsewhere (active classes).
    await expect(mayStartDirectMessage(client, 'org', tutor('a'), parent)).resolves.toBe(
      true,
    );
  });

  it('applies the student rule', async () => {
    const client = fakeSupabase() as unknown as Client;
    withMessaging({ studentDirectMessages: 'anyone' });
    await expect(mayStartDirectMessage(client, 'org', student, staff)).resolves.toBe(
      true,
    );
    withMessaging({ studentDirectMessages: 'none' });
    await expect(mayStartDirectMessage(client, 'org', student, tutor('t'))).resolves.toBe(
      false,
    );
  });

  it('limits students to tutors and their own guardians', async () => {
    withMessaging({ studentDirectMessages: 'tutors_and_family' });
    const unlinked = fakeSupabase([]);
    await expect(
      mayStartDirectMessage(unlinked as unknown as Client, 'org', student, tutor('t')),
    ).resolves.toBe(true);
    await expect(
      mayStartDirectMessage(unlinked as unknown as Client, 'org', student, staff),
    ).resolves.toBe(false);
    await expect(
      mayStartDirectMessage(unlinked as unknown as Client, 'org', student, parent),
    ).resolves.toBe(false);

    const linked = fakeSupabase([{ id: 'link-1' }]);
    await expect(
      mayStartDirectMessage(linked as unknown as Client, 'org', student, parent),
    ).resolves.toBe(true);
    expect(linked.from).toHaveBeenCalledWith('family_links');
    expect(linked.chain.eq).toHaveBeenCalledWith('guardian_account_id', 'mum-acct');
    expect(linked.chain.eq).toHaveBeenCalledWith('child_account_id', 'kid-acct');
  });
});
