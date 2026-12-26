import { describe, expect, it, vi } from 'vitest';
import type { OrgAccessVM } from '@iconicedu/shared-types';

import {
  adminForbiddenPage,
  adminRouteRequirement,
  checkAdminRoute,
  mayOpenAdminRoute,
} from '@iconicedu/web/lib/admin/admin-route-gate';

function access(roles: string[], permissions: string[]): OrgAccessVM {
  return {
    orgId: 'org-1',
    accountId: 'acc-1',
    roles,
    isPrimaryOwner: false,
    customRole: null,
    permissions,
  } as OrgAccessVM;
}

function respond(status: number, body?: unknown) {
  return vi
    .fn()
    .mockResolvedValue(
      new Response(body === undefined ? null : JSON.stringify(body), { status }),
    );
}

describe('adminRouteRequirement', () => {
  it('maps each admin page to the permission it needs', () => {
    expect(adminRouteRequirement('/i/admin/settings/roles')).toEqual({
      orgSlug: 'i',
      permission: 'roles.manage',
    });
    expect(adminRouteRequirement('/i/admin/billing/invoices/x')?.permission).toBe(
      'billing.view',
    );
    expect(adminRouteRequirement('/i/admin/channels/new/')?.permission).toBe(
      'channels.view',
    );
  });

  it('asks for each report’s own permission', () => {
    const permission = (path: string) => adminRouteRequirement(path)?.permission;
    expect(permission('/i/admin/reports')).toBe('reports.view');
    expect(permission('/i/admin/reports/finance')).toBe('reports.finance');
    expect(permission('/i/admin/reports/people')).toBe('reports.people');
  });

  it('needs only the admin area for the admin landing page', () => {
    expect(adminRouteRequirement('/i/admin')).toEqual({ orgSlug: 'i', permission: null });
  });

  it('ignores pages outside the admin area and API routes', () => {
    expect(adminRouteRequirement('/i')).toBeNull();
    expect(adminRouteRequirement('/i/administrator')).toBeNull();
    expect(adminRouteRequirement('/api/admin/channels/participants')).toBeNull();
  });
});

describe('mayOpenAdminRoute', () => {
  const roles = { orgSlug: 'i', permission: 'roles.manage' } as const;

  it('needs an admin-area role and the page permission', () => {
    expect(mayOpenAdminRoute(access(['owner'], ['roles.manage']), roles)).toBe(true);
    expect(mayOpenAdminRoute(access(['staff'], ['users.view']), roles)).toBe(false);
    // A permission without an admin-area role is not enough.
    expect(mayOpenAdminRoute(access(['guardian'], ['roles.manage']), roles)).toBe(false);
  });

  it('opens deliveries but not the test library from a team (ADR-037)', () => {
    const team = {
      ...access(['staff'], []),
      teamPermissions: ['assessments.view', 'assessments.assign'],
    } as OrgAccessVM;
    const deliveries = adminRouteRequirement('/i/admin/assessments/deliveries/d-1')!;
    const tests = adminRouteRequirement('/i/admin/assessments/tests/t-1')!;
    expect(tests.roleOnly).toBe(true);
    expect(mayOpenAdminRoute(team, deliveries)).toBe(true);
    expect(mayOpenAdminRoute(team, tests)).toBe(false);
    expect(mayOpenAdminRoute(access(['staff'], ['assessments.view']), tests)).toBe(true);
  });
});

describe('checkAdminRoute', () => {
  const requirement = { orgSlug: 'i', permission: 'roles.manage' } as const;

  it('asks apps/api with the caller’s token and allows a permitted person', async () => {
    const fetchImpl = respond(200, access(['owner'], ['roles.manage']));
    await expect(
      checkAdminRoute(requirement, 'token-1', 'http://api.test', fetchImpl),
    ).resolves.toEqual({ kind: 'allow' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.test/org-access/slug/i/me',
      expect.objectContaining({ headers: { Authorization: 'Bearer token-1' } }),
    );
  });

  it('denies staff without the permission, and people outside the workspace', async () => {
    await expect(
      checkAdminRoute(
        requirement,
        't',
        'http://api.test',
        respond(200, access(['staff'], [])),
      ),
    ).resolves.toMatchObject({ kind: 'deny' });
    await expect(
      checkAdminRoute(requirement, 't', 'http://api.test', respond(403, {})),
    ).resolves.toEqual({ kind: 'deny', requirement, access: null });
  });

  it('leaves expired sessions and unknown workspaces to the page', async () => {
    for (const status of [401, 404]) {
      await expect(
        checkAdminRoute(requirement, 't', 'http://api.test', respond(status, {})),
      ).resolves.toEqual({ kind: 'pass' });
    }
  });

  it('fails closed when apps/api cannot answer', async () => {
    const down = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    for (const fetchImpl of [down, respond(500, {}), respond(200, { nope: true })]) {
      await expect(
        checkAdminRoute(requirement, 't', 'http://api.test', fetchImpl),
      ).resolves.toEqual({ kind: 'unavailable' });
    }
  });
});

describe('adminForbiddenPage', () => {
  it('names the missing permission and links to a page they can open', () => {
    const html = adminForbiddenPage(
      { orgSlug: 'i', permission: 'roles.manage' },
      access(['staff'], ['users.view']),
    );
    expect(html).toContain('You don’t have access to this page');
    expect(html).toContain('“Roles &amp; permissions”');
    expect(html).toContain('href="/i/admin/users"');
  });

  it('sends people with no admin role home', () => {
    const html = adminForbiddenPage({ orgSlug: 'i', permission: null }, null);
    expect(html).toContain('an owner, admin or staff role');
    expect(html).toContain('href="/i"');
  });
});
