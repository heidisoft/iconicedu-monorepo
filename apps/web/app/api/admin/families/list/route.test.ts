import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@iconicedu/web/app/api/admin/families/list/route';
import { resolveAppUrl } from '@iconicedu/web/lib/config/app-url';

const createSupabaseServerClient = vi.fn();
const buildOrgBySlug = vi.fn();
const requireAdminOrgContext = vi.fn();
const getAdminFamilyRows = vi.fn();
const staffSummary = vi.fn();
const APP_URL = resolveAppUrl();

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: (...args: unknown[]) => createSupabaseServerClient(...args),
}));

vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: (...args: unknown[]) => buildOrgBySlug(...args),
}));

vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: (...args: unknown[]) => requireAdminOrgContext(...args),
}));

vi.mock('@iconicedu/web/lib/admin/families', () => ({
  getAdminFamilyRows: (...args: unknown[]) => getAdminFamilyRows(...args),
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => ({}) }));
vi.mock('@iconicedu/web/lib/api/staff-assignments', () => ({
  staffAssignmentsApi: { summary: (...args: unknown[]) => staffSummary(...args) },
}));

describe('GET /api/admin/families/list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSupabaseServerClient.mockResolvedValue({ id: 'supabase-client' });
    buildOrgBySlug.mockResolvedValue({ id: 'org-1', slug: 'acme' });
    requireAdminOrgContext.mockResolvedValue({
      ok: true,
      orgId: 'org-1',
      actorProfileId: 'profile-1',
    });
    getAdminFamilyRows.mockResolvedValue([]);
  });

  it('rejects non-admin users before loading family rows', async () => {
    requireAdminOrgContext.mockResolvedValueOnce({
      ok: false,
      status: 403,
      message: 'Forbidden',
    });

    const response = await GET(
      new Request(`${APP_URL}/api/admin/families/list?orgSlug=acme`),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      success: false,
      message: 'Forbidden',
    });
    expect(getAdminFamilyRows).not.toHaveBeenCalled();
  });

  const row = (id: string) => ({
    familyId: id,
    displayName: id,
    guardians: [],
    children: [],
    pendingInvites: [],
  });
  const list = async (staff?: string) => {
    const query = staff ? `&staff=${staff}` : '';
    const response = await GET(
      new Request(`${APP_URL}/api/admin/families/list?orgSlug=acme${query}`),
    );
    const body = (await response.json()) as {
      rows?: Array<{ familyId: string; staff?: unknown }>;
    };
    return { status: response.status, rows: body.rows ?? [] };
  };
  const lead = { profileId: 'p1', displayName: 'Sam', avatarUrl: null, active: true };

  it('filters by who looks after each, and shows the lead', async () => {
    getAdminFamilyRows.mockResolvedValue([row('led'), row('stale'), row('nobody')]);
    staffSummary.mockResolvedValue({
      targets: [
        { targetId: 'led', lead, mine: 'team' },
        { targetId: 'stale', lead: { ...lead, active: false }, mine: null },
      ],
    });
    const mine = await list('mine');
    expect(mine.rows).toMatchObject([{ familyId: 'led', staff: { lead, mine: 'team' } }]);
    expect(staffSummary).toHaveBeenCalledWith({}, 'org-1', 'family');
    const needs = (await list('needs-lead')).rows.map((r) => r.familyId).sort();
    expect(needs).toEqual(['nobody', 'stale']);
    expect((await list('all')).rows).toHaveLength(3);
  });

  it('asks for nothing without the feature, and survives a failed lookup only in full lists', async () => {
    getAdminFamilyRows.mockResolvedValue([row('led')]);
    staffSummary.mockRejectedValue(new Error('down'));
    expect((await list()).rows[0]).not.toHaveProperty('staff');
    expect(staffSummary).not.toHaveBeenCalled();
    expect(await list('all')).toMatchObject({ status: 200, rows: [{ familyId: 'led' }] });
    expect((await list('mine')).status).toBe(500);
  });

  it('asks the API for archived families only from the Archived view (ADR-040)', async () => {
    getAdminFamilyRows.mockResolvedValue([row('gone')]);
    staffSummary.mockResolvedValue({ targets: [] });
    const response = await GET(
      new Request(
        `${APP_URL}/api/admin/families/list?orgSlug=acme&staff=archived&status=archived`,
      ),
    );
    expect(response.status).toBe(200);
    expect(getAdminFamilyRows).toHaveBeenLastCalledWith('org-1', 'archived');
    // The Archived view is not a staff view: its rows are not filtered by lead.
    await expect(response.json()).resolves.toMatchObject({
      rows: [{ familyId: 'gone', staff: null }],
    });
    await list('all');
    expect(getAdminFamilyRows).toHaveBeenLastCalledWith('org-1', 'active');
  });
});
