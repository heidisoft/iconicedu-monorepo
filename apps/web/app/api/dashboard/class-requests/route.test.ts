import { describe, expect, it, vi, beforeEach } from 'vitest';

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { POST } from './route';

const supabase = { auth: {} };
const post = vi.fn();
const requireAuthedUserMock = vi.fn();
const buildOrgBySlugMock = vi.fn();
const resolveEffectiveProfileMock = vi.fn();

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => supabase,
}));
vi.mock('@iconicedu/web/lib/api/http-client', async () => {
  const actual = await vi.importActual<
    typeof import('@iconicedu/web/lib/api/http-client')
  >('@iconicedu/web/lib/api/http-client');
  return { ...actual, createApiClient: () => ({ post }) };
});
vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: (...args: unknown[]) => requireAuthedUserMock(...args),
}));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: (...args: unknown[]) => buildOrgBySlugMock(...args),
}));
vi.mock('@iconicedu/web/lib/family-view/effective-profile', () => ({
  resolveEffectiveProfileForAuthUserInOrg: (...args: unknown[]) =>
    resolveEffectiveProfileMock(...args),
}));

const request = (body: unknown) =>
  new Request('http://localhost/api/dashboard/class-requests', {
    method: 'POST',
    body: JSON.stringify(body),
  });

const valid = {
  orgSlug: 'academy',
  requestIntent: 'ongoing-tutoring',
  studentProfileIds: ['child-1'],
  subjects: ['Math'],
  learningGoals: 'Fractions',
};

/** ADR-038 phase 3d: the request itself is made by apps/api. */
describe('POST /api/dashboard/class-requests', () => {
  beforeEach(() => {
    post.mockReset().mockResolvedValue({ success: true, channelId: 'channel-1' });
    requireAuthedUserMock.mockReset().mockResolvedValue({ id: 'auth-1' });
    buildOrgBySlugMock.mockReset().mockResolvedValue({ id: 'org-1' });
    resolveEffectiveProfileMock.mockReset().mockResolvedValue({
      effectiveProfile: { id: 'child-1', kind: 'child' },
    });
  });

  it('returns 400 for an invalid payload without calling the API', async () => {
    const response = await POST(request({ orgSlug: 'academy' }));
    expect(response.status).toBe(400);
    expect(post).not.toHaveBeenCalled();
  });

  it('returns 404 when the workspace is not found', async () => {
    buildOrgBySlugMock.mockResolvedValue(null);
    const response = await POST(request(valid));
    expect(response.status).toBe(404);
    expect(post).not.toHaveBeenCalled();
  });

  it('sends the request to apps/api as the profile the person is acting as', async () => {
    const response = await POST(
      request({ ...valid, otherSubject: '', specialRequirements: 'Mornings' }),
    );
    expect(resolveEffectiveProfileMock).toHaveBeenCalledWith(supabase, {
      authUserId: 'auth-1',
      orgId: 'org-1',
    });
    expect(post).toHaveBeenCalledWith('/onboarding/class-request', {
      orgId: 'org-1',
      requesterProfileId: 'child-1',
      requestIntent: 'ongoing-tutoring',
      studentProfileIds: ['child-1'],
      subjects: ['Math'],
      otherSubject: null,
      learningGoals: 'Fractions',
      specialRequirements: 'Mornings',
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      channelId: 'channel-1',
    });
  });

  it('passes on what apps/api refused, with its status', async () => {
    post.mockRejectedValue(
      new ApiHttpError(403, 'Only parents and students can request classes.'),
    );
    const response = await POST(request(valid));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      success: false,
      message: 'Only parents and students can request classes.',
    });
  });
});
