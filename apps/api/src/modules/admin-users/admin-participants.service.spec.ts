import { ForbiddenException } from '@nestjs/common';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createFakeSupabase } from '../../../test/fake-supabase';
import { AdminParticipantsService } from './admin-participants.service';

jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/auth/org-access', () => ({
  loadOrgAccess: jest.fn(),
}));

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER_ORG = '00000000-0000-4000-8000-000000000002';

function profile(
  id: string,
  accountId: string,
  kind: string,
  name: Record<string, unknown>,
  orgId = ORG,
) {
  return {
    id,
    org_id: orgId,
    account_id: accountId,
    kind,
    avatar_source: 'seed',
    avatar_seed: id,
    timezone: 'UTC',
    created_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...name,
  };
}

function world() {
  return createFakeSupabase({
    accounts: [
      {
        id: 'acc-mum',
        org_id: ORG,
        email: 'mum@example.test',
        status: 'active',
        deleted_at: null,
      },
      { id: 'acc-kid', org_id: ORG, email: null, status: 'active', deleted_at: null },
      {
        id: 'acc-tutor',
        org_id: ORG,
        email: 'tutor@example.test',
        status: 'active',
        deleted_at: null,
      },
      {
        id: 'acc-invited',
        org_id: ORG,
        email: 'new@example.test',
        status: 'invited',
        deleted_at: null,
      },
      {
        id: 'acc-gone',
        org_id: ORG,
        email: 'gone@example.test',
        status: 'active',
        deleted_at: '2026-12-02T00:00:00Z',
      },
      {
        id: 'acc-else',
        org_id: OTHER_ORG,
        email: 'else@example.test',
        status: 'active',
        deleted_at: null,
      },
    ],
    profiles: [
      profile('p-mum', 'acc-mum', 'guardian', { first_name: 'Maya', last_name: 'Ray' }),
      profile('p-kid', 'acc-kid', 'child', { display_name: 'Ava' }),
      profile('p-tutor', 'acc-tutor', 'educator', { display_name: 'Tia' }),
      profile('p-invited', 'acc-invited', 'guardian', { display_name: 'New' }),
      profile('p-gone', 'acc-gone', 'guardian', { display_name: 'Gone' }),
      profile('p-else', 'acc-else', 'guardian', { display_name: 'Else' }, OTHER_ORG),
    ],
    family_links: [
      {
        id: 'link-1',
        org_id: ORG,
        guardian_account_id: 'acc-mum',
        child_account_id: 'acc-kid',
        deleted_at: null,
      },
    ],
  });
}

function access(permissions: string[], teamPermissions: string[] = []) {
  (loadOrgAccess as jest.Mock).mockResolvedValue({
    orgId: ORG,
    permissions,
    teamPermissions,
  });
}

describe('AdminParticipantsService', () => {
  const service = new AdminParticipantsService();

  beforeEach(() => {
    jest.clearAllMocks();
    (createSupabaseServiceClient as jest.Mock).mockReturnValue(world());
  });

  it('lists the active people in the workspace, with a child’s guardians', async () => {
    access(['classrooms.view']);
    const people = await service.list('auth-1', ORG);

    expect(people.map((person) => person.ids.id).sort()).toEqual(
      ['p-kid', 'p-mum', 'p-tutor'].sort(),
    );
    const kid = people.find((person) => person.ids.id === 'p-kid');
    expect(kid).toMatchObject({ kind: 'child', guardianNames: ['Maya R.'] });
    const mum = people.find((person) => person.ids.id === 'p-mum');
    expect(mum).toMatchObject({ kind: 'guardian' });
    expect(mum?.profile.email).toBe('mum@example.test');
  });

  it('lets someone who may look at channels choose people too', async () => {
    access(['channels.view']);
    await expect(service.list('auth-1', ORG)).resolves.toHaveLength(3);
  });

  it('accepts the permission from one of the person’s teams', async () => {
    access([], ['classrooms.view']);
    await expect(service.list('auth-1', ORG)).resolves.toHaveLength(3);
  });

  it('refuses someone who may see neither classrooms nor channels', async () => {
    access(['users.view']);
    await expect(service.list('auth-1', ORG)).rejects.toBeInstanceOf(ForbiddenException);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });
});
