import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@iconicedu/web/app/api/admin/spaces/list/route';
import { resolveAppUrl } from '@iconicedu/web/lib/config/app-url';

const createSupabaseServerClient = vi.fn();
const buildOrgBySlug = vi.fn();
const requireAdminOrgContext = vi.fn();
const getAdminLearningSpaceRows = vi.fn();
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

vi.mock('@iconicedu/web/lib/admin/learning-spaces', () => ({
  getAdminLearningSpaceRows: (...args: unknown[]) => getAdminLearningSpaceRows(...args),
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({}),
  ApiHttpError: class extends Error {
    status = 0;
  },
}));
vi.mock('@iconicedu/web/lib/api/staff-assignments', () => ({
  staffAssignmentsApi: { summary: (...args: unknown[]) => staffSummary(...args) },
}));

describe('GET /api/admin/spaces/list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createSupabaseServerClient.mockResolvedValue({ id: 'supabase-client' });
    buildOrgBySlug.mockResolvedValue({ id: 'org-1', slug: 'acme' });
    requireAdminOrgContext.mockResolvedValue({
      ok: true,
      orgId: 'org-1',
      actorProfileId: 'profile-1',
    });
    getAdminLearningSpaceRows.mockResolvedValue([]);
  });

  it('rejects non-admin users before loading learning space rows', async () => {
    requireAdminOrgContext.mockResolvedValueOnce({
      ok: false,
      status: 403,
      message: 'Forbidden',
    });

    const response = await GET(
      new Request(`${APP_URL}/api/admin/spaces/list?orgSlug=acme`),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      success: false,
      message: 'Forbidden',
    });
    expect(getAdminLearningSpaceRows).not.toHaveBeenCalled();
  });

  it('matches the free-text search against participant names', async () => {
    getAdminLearningSpaceRows.mockResolvedValueOnce([
      {
        id: 'space-1',
        title: 'Algebra I',
        status: 'active',
        subject: 'Math',
        description: null,
        created_at: '2025-01-01T00:00:00.000Z',
        updated_at: '2025-01-02T00:00:00.000Z',
        participantNames: ['Ari Stone'],
        participantDetails: [
          { id: 'profile-1', displayName: 'Ari Stone', kind: 'child' },
        ],
      },
      {
        id: 'space-2',
        title: 'Creative Writing',
        status: 'active',
        subject: 'English',
        description: null,
        created_at: '2025-01-01T00:00:00.000Z',
        updated_at: '2025-01-03T00:00:00.000Z',
        participantNames: ['Maya Chen'],
        participantDetails: [
          { id: 'profile-2', displayName: 'Maya Chen', kind: 'child' },
        ],
      },
    ]);

    const response = await GET(
      new Request(`${APP_URL}/api/admin/spaces/list?orgSlug=acme&search=maya`),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      total: 1,
      rows: [{ id: 'space-2', title: 'Creative Writing' }],
    });
  });

  const row = (id: string, status = 'active') => ({
    id,
    title: id,
    status,
    created_at: '2025-01-01T00:00:00.000Z',
    participantDetails: [],
  });
  const list = async (staff?: string) => {
    const query = staff ? `&staff=${staff}` : '';
    const response = await GET(
      new Request(`${APP_URL}/api/admin/spaces/list?orgSlug=acme${query}`),
    );
    const body = (await response.json()) as {
      rows?: Array<{ id: string; staff?: unknown }>;
    };
    return { status: response.status, rows: body.rows ?? [] };
  };
  const lead = { profileId: 'p1', displayName: 'Sam', avatarUrl: null, active: true };

  it('filters by who looks after each, and shows the lead', async () => {
    getAdminLearningSpaceRows.mockResolvedValue([
      row('led'),
      row('stale'),
      row('nobody'),
      row('old', 'archived'),
    ]);
    staffSummary.mockResolvedValue({
      targets: [
        { targetId: 'led', lead, mine: 'team' },
        { targetId: 'stale', lead: { ...lead, active: false }, mine: null },
      ],
    });
    const mine = await list('mine');
    expect(mine.rows).toMatchObject([{ id: 'led', staff: { lead, mine: 'team' } }]);
    expect(staffSummary).toHaveBeenCalledWith({}, 'org-1', 'classroom');
    const needs = (await list('needs-lead')).rows.map((r) => r.id).sort();
    expect(needs).toEqual(['nobody', 'stale']);
    expect((await list('all')).rows).toHaveLength(4);
  });

  it('asks for nothing without the feature, and survives a failed lookup only in full lists', async () => {
    getAdminLearningSpaceRows.mockResolvedValue([row('led')]);
    staffSummary.mockRejectedValue(new Error('down'));
    expect((await list()).rows[0]).not.toHaveProperty('staff');
    expect(staffSummary).not.toHaveBeenCalled();
    expect(await list('all')).toMatchObject({ status: 200, rows: [{ id: 'led' }] });
    expect((await list('mine')).status).toBe(500);
  });
});
