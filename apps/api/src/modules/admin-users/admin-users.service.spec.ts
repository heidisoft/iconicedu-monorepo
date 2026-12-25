import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  holdsPermissionOn,
  requireOrgPermissionOn,
} from '@iconicedu/api/lib/auth/team-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseAdminProfileDetails } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadAccountRoles: jest.fn(),
  loadOrgAccess: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/team-access', () => ({
  holdsPermissionOn: jest.fn(),
  requireOrgPermissionOn: jest.fn(),
}));
const editor = (permissions: string[]) =>
  jest
    .mocked(loadOrgAccess)
    .mockResolvedValue({ accountId: 'admin-account', permissions } as never);

const ORG = '00000000-0000-4000-8000-000000000001';
const PROFILE = '00000000-0000-4000-8000-000000000002';
const WEEK = { Mon: [9, 10], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };

type Call = { table: string; op: string; payload?: unknown; filters: unknown[][] };

function fakeSupabase(profileKind: string | null) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    calls.push(call);
    const result = () =>
      table === 'profiles'
        ? {
            data: profileKind
              ? { id: PROFILE, kind: profileKind, account_id: 'person-account' }
              : null,
            error: null,
          }
        : table === 'educator_profiles' && call.op === 'select'
          ? { data: { certifications: [{ name: 'TEFL', issuer: 'Board' }] }, error: null }
          : { data: null, error: null };
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve(result()),
      maybeSingle: async () => result(),
    };
    for (const op of ['upsert', 'insert', 'delete', 'update']) {
      chain[op] = (payload?: unknown) => {
        call.op = op;
        call.payload = payload;
        return chain;
      };
    }
    for (const filter of ['select', 'eq', 'is', 'not', 'in']) {
      chain[filter] = (...args: unknown[]) => {
        if (filter !== 'select') call.filters.push([filter, ...args]);
        return chain;
      };
    }
    return chain;
  };
  return { client: { from }, calls };
}

describe('AdminUsersService.saveProfileDetails', () => {
  const service = new AdminUsersService();

  beforeEach(() => {
    jest.resetAllMocks();
    editor(['users.update']);
  });

  it('saves staff job details, weekly availability and specialties', async () => {
    const { client, calls } = fakeSupabase('staff');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    await service.saveProfileDetails(
      'auth-user',
      ORG,
      PROFILE,
      parseAdminProfileDetails({
        kind: 'staff',
        jobTitle: ' Ops lead ',
        weeklyAvailability: WEEK,
        specialties: ['Billing', 'Billing', 'Onboarding'],
      }),
    );

    expect(loadOrgAccess).toHaveBeenCalledWith('auth-user', ORG);
    expect(calls.find((c) => c.table === 'staff_profiles')?.payload).toEqual({
      profile_id: PROFILE,
      org_id: ORG,
      updated_by: 'admin-account',
      job_title: 'Ops lead',
      weekly_availability: WEEK,
    });
    const specialtyCalls = calls.filter((c) => c.table === 'staff_profile_specialties');
    expect(specialtyCalls.map((c) => c.op)).toEqual(['delete', 'insert']);
    expect(specialtyCalls[1].payload).toEqual([
      expect.objectContaining({ specialty: 'Billing', profile_id: PROFILE }),
      expect.objectContaining({ specialty: 'Onboarding', profile_id: PROFILE }),
    ]);
  });

  it('keeps certification metadata and replaces tutor subject sets', async () => {
    const { client, calls } = fakeSupabase('educator');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    await service.saveProfileDetails(
      'auth-user',
      ORG,
      PROFILE,
      parseAdminProfileDetails({
        kind: 'educator',
        details: {
          subjects: ['Math'],
          gradeLevels: [{ gradeId: 'grade_3' }],
          certifications: ['TEFL', 'CELTA'],
        },
      }),
    );

    const upsert = calls.find(
      (c) => c.table === 'educator_profiles' && c.op === 'upsert',
    );
    expect((upsert?.payload as { certifications: unknown }).certifications).toEqual([
      { name: 'TEFL', issuer: 'Board' },
      { name: 'CELTA' },
    ]);
    const subjects = calls.filter((c) => c.table === 'educator_profile_subjects');
    expect(subjects.map((c) => c.op)).toEqual(['upsert', 'delete']);
    expect(subjects[1].filters).toContainEqual(['not', 'subject', 'in', '("Math")']);
  });

  it('only writes the student fields that were sent', async () => {
    const { client, calls } = fakeSupabase('child');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    await service.saveProfileDetails(
      'auth-user',
      ORG,
      PROFILE,
      parseAdminProfileDetails({ kind: 'child', schoolName: 'New School' }),
    );

    expect(calls.find((c) => c.table === 'child_profiles')?.payload).toEqual({
      profile_id: PROFILE,
      org_id: ORG,
      updated_by: 'admin-account',
      school_name: 'New School',
    });
    expect(calls.some((c) => c.table === 'child_profile_grade_level')).toBe(false);
  });

  it('rejects a kind that does not match the profile', async () => {
    const { client } = fakeSupabase('guardian');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    await expect(
      service.saveProfileDetails('auth-user', ORG, PROFILE, { kind: 'staff' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses callers who may not edit this person, by role or team', async () => {
    const { client } = fakeSupabase('staff');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    editor([]);
    jest.mocked(holdsPermissionOn).mockResolvedValue(false);
    await expect(
      service.saveProfileDetails('auth-user', ORG, PROFILE, { kind: 'staff' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a team that looks after the person edit them (ADR-037)', async () => {
    const { client } = fakeSupabase('child');
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    editor([]);
    jest.mocked(holdsPermissionOn).mockResolvedValue(true);
    await expect(
      service.saveProfileDetails('auth-user', ORG, PROFILE, { kind: 'child' }),
    ).resolves.toEqual({ success: true });
  });
});

describe('parseAdminProfileDetails', () => {
  it.each([
    [{ kind: 'guardian' }],
    [{ kind: 'staff', weeklyAvailability: { Mon: [25] } }],
    [{ kind: 'staff', specialties: [''] }],
    [{ kind: 'educator' }],
    [{ kind: 'educator', details: { subjects: [], gradeLevels: [] } }],
    [{ kind: 'child', gradeLevel: 'not-a-grade' }],
  ])('rejects %j', (body) => {
    expect(() => parseAdminProfileDetails(body)).toThrow(BadRequestException);
  });
});

describe('AdminUsersService.getFamily', () => {
  const service = new AdminUsersService();
  const CHILD = '00000000-0000-4000-8000-0000000000c1';
  const GUARDIAN = '00000000-0000-4000-8000-0000000000a1';
  const SECOND_GUARDIAN = '00000000-0000-4000-8000-0000000000a2';

  function familySupabase(tables: Record<string, unknown[]>) {
    const filters: Record<string, unknown[][]> = {};
    const from = (table: string) => {
      filters[table] = [];
      const chain: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: tables[table] ?? [], error: null }),
      };
      for (const op of ['select', 'eq', 'is', 'in', 'or', 'returns']) {
        chain[op] = (...args: unknown[]) => {
          if (op !== 'select' && op !== 'returns') filters[table].push([op, ...args]);
          return chain;
        };
      }
      return chain;
    };
    return { client: { from }, filters };
  }

  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(requireOrgPermissionOn).mockResolvedValue({
      accountId: 'admin-account',
    } as never);
  });

  it('lists a student’s guardians with names and emails, sorted by name', async () => {
    const { client, filters } = familySupabase({
      family_links: [
        {
          guardian_account_id: SECOND_GUARDIAN,
          child_account_id: CHILD,
          relation: 'parent',
        },
        { guardian_account_id: GUARDIAN, child_account_id: CHILD, relation: 'guardian' },
      ],
      profiles: [
        { id: 'p-a1', account_id: GUARDIAN, display_name: 'Alex Parent' },
        { id: 'p-a2', account_id: SECOND_GUARDIAN, display_name: 'Zoe Parent' },
      ],
      accounts: [
        { id: GUARDIAN, email: 'alex@example.com' },
        { id: SECOND_GUARDIAN, email: 'zoe@example.com' },
      ],
    });
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const family = await service.getFamily('auth-user', ORG, CHILD);

    expect(requireOrgPermissionOn).toHaveBeenCalledWith('auth-user', ORG, 'users.view', {
      accountId: CHILD,
    });
    expect(filters.family_links).toEqual(
      expect.arrayContaining([
        ['eq', 'org_id', ORG],
        ['is', 'deleted_at', null],
        ['or', `guardian_account_id.eq.${CHILD},child_account_id.eq.${CHILD}`],
      ]),
    );
    expect(family.children).toEqual([]);
    expect(family.guardians).toEqual([
      {
        accountId: GUARDIAN,
        profileId: 'p-a1',
        displayName: 'Alex Parent',
        email: 'alex@example.com',
        relation: 'guardian',
      },
      {
        accountId: SECOND_GUARDIAN,
        profileId: 'p-a2',
        displayName: 'Zoe Parent',
        email: 'zoe@example.com',
        relation: 'parent',
      },
    ]);
  });

  it('lists a guardian’s children and skips accounts that no longer exist', async () => {
    const { client } = familySupabase({
      family_links: [
        { guardian_account_id: GUARDIAN, child_account_id: CHILD, relation: 'guardian' },
        {
          guardian_account_id: GUARDIAN,
          child_account_id: 'deleted-child',
          relation: 'guardian',
        },
      ],
      profiles: [{ id: 'p-c1', account_id: CHILD, display_name: null }],
      accounts: [{ id: CHILD, email: 'kid@example.com' }],
    });
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const family = await service.getFamily('auth-user', ORG, GUARDIAN);

    expect(family.guardians).toEqual([]);
    expect(family.children).toEqual([
      expect.objectContaining({ accountId: CHILD, displayName: 'kid@example.com' }),
    ]);
  });

  it('returns empty lists without loading members when there are no links', async () => {
    const { client, filters } = familySupabase({ family_links: [] });
    jest.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    await expect(service.getFamily('auth-user', ORG, CHILD)).resolves.toEqual({
      guardians: [],
      children: [],
    });
    expect(filters.profiles).toBeUndefined();
  });

  it('refuses callers who may not view this person', async () => {
    jest.mocked(requireOrgPermissionOn).mockRejectedValue(new ForbiddenException());
    await expect(service.getFamily('auth-user', ORG, CHILD)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
