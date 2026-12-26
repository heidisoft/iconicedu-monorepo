import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@iconicedu/web/app/api/activity-feed/read/route';

const requireEffectiveActorContext = vi.fn();
const post = vi.fn();

vi.mock('@iconicedu/web/lib/family-view/actor-context', () => ({
  requireEffectiveActorContext: (...args: unknown[]) =>
    requireEffectiveActorContext(...args),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({})),
}));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post: (...args: unknown[]) => post(...args) }),
}));

const send = (ids: unknown[]) =>
  POST(
    new Request('http://localhost/api/activity-feed/read', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  );

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('POST /api/activity-feed/read', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    post.mockResolvedValue({ updated: 2 });
    requireEffectiveActorContext.mockResolvedValue({
      account: { id: 'account-1', org_id: 'org-1' },
      profile: { id: 'profile-1' },
    });
  });

  it('asks apps/api to mark the acting profile’s items read, once each', async () => {
    const response = await send([A, B, A]);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ updated: 2 });
    expect(post).toHaveBeenCalledWith('/activity-feed/read', {
      orgId: 'org-1',
      profileId: 'profile-1',
      ids: [A, B],
    });
  });

  it('drops grouped and non-uuid ids, and skips the call when none are left', async () => {
    await send([A, 'group-1:original-parent', 'not-a-uuid']);
    expect(post).toHaveBeenCalledWith(
      '/activity-feed/read',
      expect.objectContaining({ ids: [A] }),
    );

    post.mockClear();
    const response = await send(['not-a-uuid']);
    expect(await response.json()).toEqual({ updated: 0 });
    expect(post).not.toHaveBeenCalled();
  });

  it('returns 500 when the API refuses', async () => {
    post.mockRejectedValueOnce(new Error('boom'));
    const response = await send([A]);
    expect(response.status).toBe(500);
  });
});
