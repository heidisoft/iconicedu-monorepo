import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from './route';

const APP_URL = 'http://localhost:3000';
const { mockSessionGetUser, mockApiPost, mockWorkspaceSlug, mockDefaultLoginPath } =
  vi.hoisted(() => ({
    mockSessionGetUser: vi.fn(),
    mockApiPost: vi.fn(),
    mockWorkspaceSlug: vi.fn(),
    mockDefaultLoginPath: vi.fn(),
  }));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => ({
    auth: {
      getUser: mockSessionGetUser,
    },
  })),
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: vi.fn(() => ({ post: mockApiPost })),
}));

vi.mock('@iconicedu/web/lib/org/request-workspace', () => ({
  getRequestWorkspaceSlug: mockWorkspaceSlug,
}));

vi.mock('@iconicedu/web/lib/org/resolve-auth-path', () => ({
  resolveDefaultOrgLoginPath: mockDefaultLoginPath,
}));

vi.mock('@iconicedu/web/lib/analytics/report-error', () => ({
  reportWebObservedError: vi.fn(),
}));

const ORG = { id: 'org-1', slug: 'iconic-academy' };
const now = new Date().toISOString();

function account(overrides: Record<string, unknown> = {}) {
  return {
    id: 'account-1',
    org_id: 'org-1',
    status: 'active',
    primary_role: 'guardian',
    role_status: 'active',
    onboarding_completed_at: now,
    ...overrides,
  };
}

const guardianRole = [{ id: 'role-1', org_id: 'org-1', role_key: 'guardian' }];

function activate(query = '') {
  return POST(
    new Request(`${APP_URL}/api/accounts/activate${query}`, { method: 'POST' }),
  );
}

describe('POST /api/accounts/activate', () => {
  beforeEach(() => {
    mockSessionGetUser.mockReset();
    mockApiPost.mockReset();
    mockWorkspaceSlug.mockReset();
    mockDefaultLoginPath.mockReset();
    mockSessionGetUser.mockResolvedValue({
      data: { user: { id: 'auth-1', email: 'person@example.test' } },
    });
  });

  it('returns unauthorized without auth user', async () => {
    mockSessionGetUser.mockResolvedValueOnce({ data: { user: null } });

    const response = await activate();

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('signs in through apps/api and sends a finished account to its dashboard', async () => {
    mockWorkspaceSlug.mockResolvedValueOnce('iconic-academy');
    mockApiPost.mockResolvedValueOnce({
      status: 'active',
      account: account(),
      roles: guardianRole,
      org: ORG,
    });

    const response = await activate();
    const body = await response.json();

    expect(mockApiPost).toHaveBeenCalledWith('/accounts/sign-in', {
      orgSlug: null,
      intent: null,
      preferSlug: 'iconic-academy',
    });
    expect(response.status).toBe(200);
    expect(body.status).toBe('active');
    expect(body.onboarding.destination).toBe('/iconic-academy');
    expect(body.onboarding.requiresRoleSelection).toBe(false);
  });

  it('passes the requested workspace and intent, not the page workspace', async () => {
    mockApiPost.mockResolvedValueOnce({ status: 'needs_org_setup', org: ORG });

    const response = await activate('?org=Iconic-Academy&intent=login');
    const body = await response.json();

    expect(mockApiPost).toHaveBeenCalledWith('/accounts/sign-in', {
      orgSlug: 'iconic-academy',
      intent: 'login',
      preferSlug: undefined,
    });
    expect(mockWorkspaceSlug).not.toHaveBeenCalled();
    expect(body.status).toBe('needs_org_setup');
    expect(body.onboarding.requiresOrgSetup).toBe(true);
    expect(body.onboarding.destination).toBe('/iconic-academy/get-started');
  });

  it('sends someone with no account and no workspace to the generic get-started page', async () => {
    mockApiPost.mockResolvedValueOnce({ status: 'needs_org_setup', org: null });

    const body = await (await activate()).json();

    expect(body.status).toBe('needs_org_setup');
    expect(body.onboarding.destination).toBe('/i/get-started');
  });

  it('sends an unknown workspace to the default login page', async () => {
    mockApiPost.mockResolvedValueOnce({ status: 'invalid_org' });
    mockDefaultLoginPath.mockResolvedValueOnce('/iconic-academy/login');

    const body = await (await activate('?org=nowhere&intent=login')).json();

    expect(body.status).toBe('invalid_org');
    expect(body.onboarding).toEqual({
      requiresOrgSetup: false,
      requiresRoleSelection: false,
      destination: '/iconic-academy/login',
    });
  });

  it('asks a new sign-up to choose a role on the workspace get-started page', async () => {
    mockApiPost.mockResolvedValueOnce({
      status: 'active',
      account: account({
        primary_role: null,
        role_status: 'unassigned',
        onboarding_completed_at: null,
      }),
      roles: [],
      org: ORG,
    });

    const body = await (await activate('?org=iconic-academy&intent=get-started')).json();

    expect(body.status).toBe('active');
    expect(body.onboarding.requiresRoleSelection).toBe(true);
    expect(body.onboarding.destination).toBe('/iconic-academy/get-started');
  });

  it('sends an unfinished account that is only logging in back to its login page', async () => {
    mockApiPost.mockResolvedValueOnce({
      status: 'active',
      account: account({ primary_role: null, role_status: 'unassigned' }),
      roles: [],
      org: ORG,
    });

    const body = await (await activate('?org=iconic-academy&intent=login')).json();

    expect(body.onboarding.requiresRoleSelection).toBe(false);
    expect(body.onboarding.destination).toBe('/iconic-academy/login');
  });

  it('sends an account awaiting approval to the pending-access page', async () => {
    mockApiPost.mockResolvedValueOnce({
      status: 'active',
      account: account({ role_status: 'pending' }),
      roles: guardianRole,
      org: ORG,
    });

    const body = await (await activate()).json();

    expect(body.onboarding.destination).toBe('/iconic-academy/login/pending-access');
  });

  it('reports a failure from apps/api as a 500', async () => {
    mockApiPost.mockRejectedValueOnce(new Error('boom'));

    const response = await activate('?org=iconic-academy&intent=get-started');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Unable to activate account' });
  });
});
