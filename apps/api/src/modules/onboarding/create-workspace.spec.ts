import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { parseCreateWorkspaceInput } from './create-workspace.dto';
import { OnboardingService } from './onboarding.service';

jest.mock('@iconicedu/api/lib/flags/posthog-openfeature', () => ({
  ...jest.requireActual('@iconicedu/api/lib/flags/posthog-openfeature'),
  evaluateApiBooleanFlag: jest.fn(),
}));
const flag = jest.mocked(evaluateApiBooleanFlag);
beforeEach(() => flag.mockReset().mockResolvedValue(true));

type Result = { data?: unknown; error?: unknown };
type Call = { table: string; op: string; values?: unknown };

const OWNER_ROLE = { data: [{ id: 'role-1' }] };
const STAFF = {
  department: 'Operations',
  job_title: 'Director',
  weekly_availability: {},
};
const PROFILE = {
  display_name: 'Nora Q',
  first_name: 'Nora',
  last_name: 'Quinn',
  timezone: 'Australia/Sydney',
};

function setup(results: Record<string, Result> = {}) {
  const calls: Call[] = [];
  const supabase = {
    from(table: string) {
      const call: Call = { table, op: 'select' };
      calls.push(call);
      const key = () => `${table}.${call.op}`;
      const defaults: Record<string, Result> = {
        'accounts.select': { data: [{ id: 'account-1' }] },
        'user_roles.select': OWNER_ROLE,
        'staff_profiles.select': { data: STAFF },
        'orgs.insert': { data: { id: 'org-2', name: 'North', slug: 'north' } },
      };
      const chain: Record<string, unknown> = {
        then: (resolve: (value: Result) => void) =>
          resolve({ data: null, error: null, ...(results[key()] ?? defaults[key()]) }),
      };
      for (const op of ['insert', 'update', 'delete']) {
        chain[op] = (values?: unknown) => {
          Object.assign(call, { op, values });
          return chain;
        };
      }
      for (const name of [
        'select',
        'eq',
        'is',
        'in',
        'limit',
        'returns',
        'single',
        'maybeSingle',
      ]) {
        chain[name] = () => chain;
      }
      return chain;
    },
  };
  const seedDefaults = jest.fn();
  const publishSettings = jest.fn().mockResolvedValue({ id: 'setting-1' });
  const service = new OnboardingService(
    { seedDefaults } as never,
    {} as never,
    { publishSettings } as never,
  );
  const mocks = {
    requireUser: jest.fn().mockResolvedValue({
      user: { id: 'auth-1', email: 'owner@example.invalid' },
      serviceSupabase: supabase,
    }),
    getDefaultOrg: jest.fn().mockResolvedValue({ id: 'org-1' }),
    getAccountByAuthUserId: jest
      .fn()
      .mockResolvedValue({ id: 'account-1', phone_e164: '+61255500000' }),
    getProfileByAccountId: jest.fn().mockResolvedValue(PROFILE),
    getOrCreateAccount: jest.fn().mockResolvedValue({ id: 'account-2', org_id: 'org-2' }),
    upsertUserRole: jest.fn(),
    ensureProfile: jest.fn().mockResolvedValue({ id: 'profile-2' }),
    seedDefaultOrgSubjectCatalog: jest.fn(),
    ensureSupportChannel: jest.fn(),
    updateAccountRoleState: jest
      .fn()
      .mockResolvedValue({ id: 'account-2', org_id: 'org-2' }),
    getUserRoles: jest.fn().mockResolvedValue([]),
    resolveOnboardingDestinations: jest.fn().mockResolvedValue({ destination: '/north' }),
  };
  Object.assign(service, mocks);
  const write = (table: string, op: string) =>
    calls.find((call) => call.table === table && call.op === op);
  return { service, mocks, calls, write, seedDefaults, publishSettings };
}

const input = {
  name: 'North',
  slug: 'north',
  contactEmail: 'hello@example.invalid',
  contactPhone: '+61255500001',
  websiteUrl: 'https://north.example',
  address: '1 Example Street',
  timezone: 'Australia/Sydney',
  currency: 'AUD',
};

it('creates the workspace with the creator as its primary owner, keeping their details', async () => {
  const { service, mocks, write, seedDefaults } = setup();
  await expect(service.bootstrapOrg('token', input)).resolves.toMatchObject({
    org: { slug: 'north' },
    onboarding: { destination: '/north' },
  });
  expect(write('orgs', 'insert')?.values).toMatchObject({
    name: 'North',
    slug: 'north',
    contact_email: 'hello@example.invalid',
    contact_phone: '+61255500001',
    website_url: 'https://north.example',
    address: '1 Example Street',
    timezone: 'Australia/Sydney',
  });
  expect(mocks.upsertUserRole).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      orgId: 'org-2',
      accountId: 'account-2',
      roleKey: 'owner',
    }),
  );
  expect(write('orgs', 'update')?.values).toEqual({
    primary_owner_account_id: 'account-2',
  });
  expect(write('profiles', 'update')?.values).toMatchObject(PROFILE);
  expect(write('staff_profiles', 'insert')?.values).toEqual({
    ...STAFF,
    profile_id: 'profile-2',
    org_id: 'org-2',
  });
  expect(write('accounts', 'update')?.values).toEqual({ phone_e164: '+61255500000' });
  expect(seedDefaults).toHaveBeenCalledWith('token', {
    orgId: 'org-2',
    profileId: 'profile-2',
  });
  expect(mocks.ensureSupportChannel).toHaveBeenCalled();
  expect(write('orgs', 'delete')).toBeUndefined();
});

it('refuses people who do not own a workspace', async () => {
  const { service, write } = setup({ 'user_roles.select': { data: [] } });
  await expect(service.bootstrapOrg('token', input)).rejects.toMatchObject({
    status: 403,
  });
  expect(write('orgs', 'insert')).toBeUndefined();
});

it('refuses owners while the feature is off, the same in every environment', async () => {
  flag.mockResolvedValue(false);
  const { service, write } = setup();
  await expect(service.bootstrapOrg('token', input)).rejects.toMatchObject({
    status: 403,
  });
  expect(flag).toHaveBeenCalledWith({
    flagKey: 'enable-workspace-creation',
    distinctId: 'auth-1',
    allowLocalOverride: false,
  });
  expect(write('orgs', 'insert')).toBeUndefined();
});

it('refuses someone with no account, except to create the very first workspace', async () => {
  const none = { 'accounts.select': { data: [] } };
  const stranger = setup(none);
  await expect(stranger.service.bootstrapOrg('token', input)).rejects.toMatchObject({
    status: 403,
  });
  flag.mockResolvedValue(false);
  const first = setup(none);
  first.mocks.getDefaultOrg.mockResolvedValue(null);
  first.mocks.getAccountByAuthUserId.mockResolvedValue(null);
  await expect(first.service.bootstrapOrg('token', input)).resolves.toMatchObject({
    success: true,
  });
});

it('starts billing in the chosen currency and timezone, leaving today free to change it', async () => {
  // 1 March in Sydney, still 28 February in UTC.
  jest.useFakeTimers({ now: new Date('2027-02-28T20:00:00Z'), doNotFake: ['nextTick'] });
  try {
    const { service, publishSettings } = setup();
    await service.bootstrapOrg('token', input);
    expect(publishSettings).toHaveBeenCalledWith(
      'auth-1',
      'org-2',
      expect.objectContaining({
        effectiveFrom: '2027-02-28',
        currency: 'AUD',
        billingTimezone: 'Australia/Sydney',
      }),
    );
  } finally {
    jest.useRealTimers();
  }
});

it.each([
  [{ name: '' }, 'Name is required'],
  [{ name: 'N'.repeat(121) }, '120 characters'],
  [{ slug: 'north/east' }, 'lowercase letters'],
  [{ slug: 'pricing' }, 'reserved'],
  [{ timezone: null }, 'timezone'],
  [{ timezone: 'Mars/Base' }, 'timezone'],
  [{ currency: 'ZZZ' }, 'currency'],
  [{ currency: undefined }, 'currency'],
  [{ contactEmail: '' }, 'contact email'],
  [{ contactEmail: 'north' }, 'contact email'],
])('rejects %j', (change, message) => {
  expect(() => parseCreateWorkspaceInput({ ...input, ...change })).toThrow(message);
});

it('tidies what was typed and leaves optional details empty', () => {
  expect(
    parseCreateWorkspaceInput({
      ...input,
      name: ' North ',
      slug: ' North ',
      currency: 'aud',
      websiteUrl: 'north.example',
      contactPhone: ' ',
      address: undefined,
    }),
  ).toEqual({ ...input, contactPhone: null, address: null });
});

it('says when the address is taken, also by a deleted workspace', async () => {
  const { service, mocks } = setup({ 'orgs.insert': { error: { code: '23505' } } });
  await expect(service.bootstrapOrg('token', input)).rejects.toMatchObject({
    status: 409,
  });
  expect(mocks.getOrCreateAccount).not.toHaveBeenCalled();
});

it('leaves nothing behind when setting it up fails', async () => {
  const { service, mocks, calls } = setup();
  mocks.ensureSupportChannel.mockRejectedValue(new Error('offline'));
  await expect(service.bootstrapOrg('token', input)).rejects.toThrow('offline');
  // Any other order is refused by the database.
  expect(calls.filter(({ op }) => op === 'delete').map(({ table }) => table)).toEqual([
    'channels',
    'profiles',
    'accounts',
    'profile_change_events',
    'orgs',
  ]);
});

it('also cleans up when billing cannot be set up', async () => {
  const { service, publishSettings, write } = setup();
  publishSettings.mockRejectedValue(new Error('refused'));
  await expect(service.bootstrapOrg('token', input)).rejects.toThrow('refused');
  expect(write('orgs', 'delete')).toBeDefined();
});
