import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@iconicedu/web/app/api/admin/users/delete-user/route';

const requireAdminOrgContext = vi.fn();
const deleteUserAction = vi.fn();
const deletes: Array<{ table: string; filters: string[] }> = [];
let account: Record<string, unknown> | null;
let otherAccounts: Array<{ id: string }>;

vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: (...args: unknown[]) => requireAdminOrgContext(...args),
}));

vi.mock('@iconicedu/web/lib/auth/admin-actions', () => ({
  deleteUserAction: (...args: unknown[]) => deleteUserAction(...args),
}));

/** Minimal service-role client: account lookup plus recorded deletes. */
vi.mock('@iconicedu/web/lib/family/queries/invite.query', () => ({
  getFamilyInviteAdminClient: () => ({
    from(table: string) {
      const filters: string[] = [];
      let isDelete = false;
      const chain = {
        select: () => chain,
        delete() {
          isDelete = true;
          return chain;
        },
        eq(column: string, value: unknown) {
          filters.push(`${column}=${value}`);
          return chain;
        },
        or(expression: string) {
          filters.push(`or(${expression})`);
          return chain;
        },
        is: () => chain,
        neq: () => chain,
        limit: () => chain,
        async maybeSingle() {
          return { data: account, error: null };
        },
        then(resolve: (value: unknown) => unknown) {
          if (isDelete) deletes.push({ table, filters });
          return Promise.resolve({
            data: isDelete ? null : otherAccounts,
            error: null,
          }).then(resolve);
        },
      };
      return chain;
    },
  }),
}));

function request(body: unknown) {
  return new Request('http://localhost/api/admin/users/delete-user', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

describe('POST /api/admin/users/delete-user', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    deletes.length = 0;
    otherAccounts = [];
    account = { id: 'acc-1', org_id: 'org-1', auth_user_id: 'auth-1' };
    requireAdminOrgContext.mockResolvedValue({
      ok: true,
      orgId: 'org-1',
      actorProfileId: 'admin-profile',
    });
    deleteUserAction.mockResolvedValue({ success: true, action: 'delete-user' });
  });

  it('requires an accountId', async () => {
    const response = await POST(request({}));
    expect(response.status).toBe(400);
    expect(deleteUserAction).not.toHaveBeenCalled();
  });

  it('404s for unknown accounts', async () => {
    account = null;
    const response = await POST(request({ accountId: 'missing' }));
    expect(response.status).toBe(404);
    expect(requireAdminOrgContext).not.toHaveBeenCalled();
  });

  it('checks admin access for the target account’s org', async () => {
    await POST(request({ accountId: 'acc-1' }));
    expect(requireAdminOrgContext).toHaveBeenCalledWith('org-1', {
      allowStaff: true,
      permission: 'users.remove',
    });
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
  ])('refuses non-admins (%i) without deleting anything', async (status, message) => {
    requireAdminOrgContext.mockResolvedValue({ ok: false, status, message });
    const response = await POST(request({ accountId: 'acc-1' }));
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toMatchObject({ success: false, message });
    expect(deleteUserAction).not.toHaveBeenCalled();
    expect(deletes).toEqual([]);
  });

  it('deletes the auth user for an admin', async () => {
    const response = await POST(request({ accountId: 'acc-1' }));
    expect(response.status).toBe(200);
    expect(deleteUserAction).toHaveBeenCalledWith({
      userId: 'auth-1',
      softDelete: false,
    });
  });

  it('keeps the sign-in of someone who belongs to another workspace', async () => {
    otherAccounts = [{ id: 'acc-elsewhere' }];
    const response = await POST(request({ accountId: 'acc-1' }));
    expect(response.status).toBe(200);
    expect(deleteUserAction).not.toHaveBeenCalled();
    expect(deletes).toHaveLength(3);
    for (const d of deletes) expect(d.filters).toContain('org_id=org-1');
  });

  it('removes only the account records when there is no auth user', async () => {
    account = { id: 'acc-2', org_id: 'org-1', auth_user_id: null };
    const response = await POST(request({ accountId: 'acc-2' }));
    expect(response.status).toBe(200);
    expect(deleteUserAction).not.toHaveBeenCalled();
    expect(deletes.map((d) => d.table).sort()).toEqual([
      'accounts',
      'family_links',
      'profiles',
    ]);
    for (const d of deletes) expect(d.filters).toContain('org_id=org-1');
  });
});
