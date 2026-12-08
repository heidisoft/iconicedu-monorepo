import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { requireAdminAccount } from '@iconicedu/api/lib/auth/require-admin-account';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { parseAdminProfileDetails } from './admin-users.dto';
import { AdminUsersService } from './admin-users.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/require-admin-account', () => ({
  requireAdminAccount: jest.fn(),
}));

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
        ? { data: profileKind ? { id: PROFILE, kind: profileKind } : null, error: null }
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
    jest.mocked(requireAdminAccount).mockResolvedValue({ accountId: 'admin-account' });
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

    expect(requireAdminAccount).toHaveBeenCalledWith('auth-user', ORG);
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

  it('refuses callers without an admin role', async () => {
    jest.mocked(requireAdminAccount).mockRejectedValue(new ForbiddenException());
    await expect(
      service.saveProfileDetails('auth-user', ORG, PROFILE, { kind: 'staff' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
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
