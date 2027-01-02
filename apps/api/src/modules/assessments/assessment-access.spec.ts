import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  requireAssessmentOrgManager,
  requireAssessmentSessionAccess,
  requireAssessmentSessionManager,
  requireAssessmentSkillManager,
  resolveAssessmentActorProfile,
} from './assessment-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { addOnsOff } from '../../../test/add-ons-mock';

// ADR-040 §8: every add-on on, unless a test switches one off.
jest.mock('@iconicedu/api/lib/org/add-ons', () =>
  jest.requireActual('../../../test/add-ons-mock').addOnsModule(),
);
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));

type Row = Record<string, unknown>;
type Filters = Record<string, unknown>;

/** Rows per table; a query returns the rows whose fields match its eq() filters. */
let tables: Record<string, Row[]>;
const queries: Array<{ table: string; filters: Filters }> = [];

function chain(table: string) {
  const filters: Filters = {};
  const match = () =>
    (tables[table] ?? []).filter((row) =>
      Object.entries(filters).every(([key, value]) =>
        Array.isArray(value) ? value.includes(row[key]) : row[key] === value,
      ),
    );
  const api = {
    select: () => api,
    eq: (key: string, value: unknown) => ((filters[key] = value), api),
    in: (key: string, values: unknown[]) => ((filters[key] = values), api),
    is: (key: string, value: unknown) => ((filters[key] = value ?? undefined), api),
    order: () => api,
    limit: () => api,
    maybeSingle: async () => {
      queries.push({ table, filters: { ...filters } });
      return { data: match()[0] ?? null, error: null };
    },
    returns: async () => {
      queries.push({ table, filters: { ...filters } });
      return { data: match(), error: null };
    },
  };
  return api;
}

const ORG = 'org-1';
const account = (id: string, authUserId: string, extra: Row = {}) => ({
  id,
  auth_user_id: authUserId,
  org_id: ORG,
  primary_role: null,
  active_profile_id: null,
  deleted_at: undefined,
  ...extra,
});

beforeEach(() => {
  queries.length = 0;
  tables = {
    accounts: [
      account('acc-learner', 'auth-learner'),
      account('acc-guardian', 'auth-guardian'),
      account('acc-staff', 'auth-staff'),
      account('acc-owner', 'auth-owner', { primary_role: 'owner' }),
      account('acc-stranger', 'auth-stranger'),
      account('acc-builtin-staff', 'auth-builtin-staff'),
    ],
    // `acc-staff` manages assessments as an admin; built-in staff may not.
    user_roles: [
      { account_id: 'acc-staff', org_id: ORG, role_key: 'admin', deleted_at: undefined },
      {
        account_id: 'acc-builtin-staff',
        org_id: ORG,
        role_key: 'staff',
        deleted_at: undefined,
      },
    ],
    profiles: [
      { id: 'prof-learner', account_id: 'acc-learner', org_id: ORG, created_at: 1 },
    ],
    family_links: [
      {
        id: 'link-1',
        org_id: ORG,
        guardian_account_id: 'acc-guardian',
        child_account_id: 'acc-learner',
        deleted_at: undefined,
      },
    ],
    assessment_skills: [{ id: 'skill-1', org_id: ORG }],
    assessment_sessions: [
      {
        id: 'sess-profile',
        profile_id: 'prof-learner',
        assessment_deliveries: { org_id: ORG },
      },
      { id: 'sess-anon', profile_id: null, assessment_deliveries: { org_id: ORG } },
    ],
  };
  jest.mocked(createSupabaseServiceClient).mockReturnValue({
    from: (table: string) => chain(table),
  } as unknown as ReturnType<typeof createSupabaseServiceClient>);
});

describe('requireAssessmentOrgManager', () => {
  it('matches the caller by auth_user_id and returns the real account id', async () => {
    await expect(
      requireAssessmentOrgManager('auth-staff', ORG, 'assessments.view'),
    ).resolves.toMatchObject({
      accountId: 'acc-staff',
      role: 'admin',
    });
    expect(queries[0]).toMatchObject({
      table: 'accounts',
      filters: { auth_user_id: 'auth-staff', org_id: ORG },
    });
  });

  it('accepts a manager primary role', async () => {
    await expect(
      requireAssessmentOrgManager('auth-owner', ORG, 'assessments.view'),
    ).resolves.toMatchObject({
      accountId: 'acc-owner',
      role: 'owner',
    });
  });

  it('rejects members without a manager role and non-members', async () => {
    await expect(
      requireAssessmentOrgManager('auth-learner', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      requireAssessmentOrgManager('auth-unknown', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('no longer accepts an account id in place of the auth user id', async () => {
    // A caller presenting an admin's *account id* as their identity must fail.
    await expect(
      requireAssessmentOrgManager('acc-owner', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('needs the assessments permission, which built-in staff lack', async () => {
    // Built-in staff run the day-to-day areas only; owners keep everything.
    await expect(
      requireAssessmentOrgManager('auth-builtin-staff', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      requireAssessmentOrgManager('auth-owner', ORG, 'assessments.view'),
    ).resolves.toMatchObject({
      role: 'owner',
    });
  });

  it('lets a view-only role read assessments but not change, send or grade them', async () => {
    tables.org_builtin_role_permissions = [
      { org_id: ORG, role_key: 'staff', permissions: ['assessments.view'] },
    ];
    await expect(
      requireAssessmentOrgManager('auth-builtin-staff', ORG, 'assessments.view'),
    ).resolves.toMatchObject({ role: 'staff' });
    for (const permission of [
      'assessments.author',
      'assessments.assign',
      'assessments.grade',
    ] as const) {
      await expect(
        requireAssessmentOrgManager('auth-builtin-staff', ORG, permission),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('ignores soft-deleted roles', async () => {
    tables.user_roles[0]!.deleted_at = '2026-01-01T00:00:00.000Z';
    await expect(
      requireAssessmentOrgManager('auth-staff', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('with the Assessments add-on off (ADR-040 §8)', () => {
  beforeEach(() => addOnsOff.add('assessments'));
  afterEach(() => addOnsOff.clear());

  it('answers 404 to managers, learners and public links alike', async () => {
    await expect(
      requireAssessmentOrgManager('auth-staff', ORG, 'assessments.view'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      requireAssessmentSessionAccess(undefined, 'sess-anon'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('resolveAssessmentActorProfile', () => {
  it('resolves the learner profile from the verified auth user', async () => {
    await expect(
      resolveAssessmentActorProfile('auth-learner', ORG),
    ).resolves.toMatchObject({
      accountId: 'acc-learner',
      profileId: 'prof-learner',
    });
  });

  it('rejects callers without an account in the org', async () => {
    await expect(
      resolveAssessmentActorProfile('auth-unknown', ORG),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('requireAssessmentSessionAccess', () => {
  it('keeps anonymous public-link sessions reachable by id', async () => {
    await expect(requireAssessmentSessionAccess(undefined, 'sess-anon')).resolves.toEqual(
      {
        sessionId: 'sess-anon',
        orgId: ORG,
        anonymous: true,
      },
    );
  });

  it.each([
    ['the learner', 'auth-learner'],
    ['a linked guardian', 'auth-guardian'],
    ['an assessment manager', 'auth-staff'],
    ['an owner', 'auth-owner'],
  ])('allows %s on a profile-bound session', async (_who, authUserId) => {
    await expect(
      requireAssessmentSessionAccess(authUserId, 'sess-profile'),
    ).resolves.toMatchObject({ anonymous: false });
  });

  it.each([
    ['signed-out callers', undefined],
    ['unrelated org members', 'auth-stranger'],
    ['users outside the org', 'auth-unknown'],
  ])('rejects %s on a profile-bound session', async (_who, authUserId) => {
    await expect(
      requireAssessmentSessionAccess(authUserId, 'sess-profile'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('404s for unknown sessions', async () => {
    await expect(
      requireAssessmentSessionAccess('auth-learner', 'missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('requireAssessmentSessionManager', () => {
  it('requires an assessment manager of the session org', async () => {
    await expect(
      requireAssessmentSessionManager('auth-staff', 'sess-profile', 'assessments.grade'),
    ).resolves.toMatchObject({ accountId: 'acc-staff' });
    await expect(
      requireAssessmentSessionManager(
        'auth-learner',
        'sess-profile',
        'assessments.grade',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      requireAssessmentSessionManager('auth-guardian', 'sess-anon', 'assessments.grade'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('requireAssessmentSkillManager', () => {
  it('requires a manager of the skill’s org', async () => {
    await expect(
      requireAssessmentSkillManager('auth-staff', 'skill-1', 'assessments.author'),
    ).resolves.toMatchObject({
      accountId: 'acc-staff',
      orgId: ORG,
    });
    await expect(
      requireAssessmentSkillManager('auth-learner', 'skill-1', 'assessments.author'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('404s for unknown skills', async () => {
    await expect(
      requireAssessmentSkillManager('auth-staff', 'missing', 'assessments.author'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
