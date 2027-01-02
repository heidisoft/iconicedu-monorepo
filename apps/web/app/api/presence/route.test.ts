import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@iconicedu/web/app/api/presence/route';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { resolveAppUrl } from '@iconicedu/web/lib/config/app-url';

const post = vi.fn();
const requireEffectiveActorContext = vi.fn();
const APP_URL = resolveAppUrl();

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => ({})),
}));

vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ post: (...args: unknown[]) => post(...args) }),
}));

vi.mock('@iconicedu/web/lib/family-view/actor-context', () => ({
  requireEffectiveActorContext: (...args: unknown[]) =>
    requireEffectiveActorContext(...args),
}));

const send = (body: unknown) =>
  POST(
    new Request(`${APP_URL}/api/presence`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

describe('POST /api/presence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    post.mockResolvedValue({ success: true });
    requireEffectiveActorContext.mockResolvedValue({
      account: { id: 'account-1', org_id: 'org-1' },
      profile: { id: 'profile-1' },
    });
  });

  it('returns 400 for invalid json body', async () => {
    const response = await send('{invalid');

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      message: 'Invalid JSON body',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('forwards online presence for the acting profile by default', async () => {
    const response = await send({});

    expect(post).toHaveBeenCalledWith('/presence', {
      orgId: 'org-1',
      profileId: 'profile-1',
      status: 'online',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
  });

  it('forwards away, and treats an unknown status as online', async () => {
    await send({ status: 'away' });
    expect(post).toHaveBeenLastCalledWith(
      '/presence',
      expect.objectContaining({ status: 'away' }),
    );

    await send({ status: 'sleeping' });
    expect(post).toHaveBeenLastCalledWith(
      '/presence',
      expect.objectContaining({ status: 'online' }),
    );
  });

  it('forwards custom status keys only when the body has them', async () => {
    await send({ status: 'online' });
    expect(post.mock.calls[0]?.[1]).not.toHaveProperty('stateText');

    await send({
      stateText: 'In a meeting',
      stateEmoji: '📅',
      stateExpiresAt: '2026-02-16T12:00:00.000Z',
    });
    expect(post).toHaveBeenLastCalledWith(
      '/presence',
      expect.objectContaining({
        stateText: 'In a meeting',
        stateEmoji: '📅',
        stateExpiresAt: '2026-02-16T12:00:00.000Z',
      }),
    );
  });

  it('forwards clearState', async () => {
    await send({ clearState: true });
    expect(post).toHaveBeenLastCalledWith(
      '/presence',
      expect.objectContaining({ clearState: true }),
    );
  });

  it('passes the API refusal status through', async () => {
    post.mockRejectedValueOnce(new ApiHttpError(400, 'stateText is too long'));

    const response = await send({ stateText: 'x'.repeat(200) });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      message: 'stateText is too long',
    });
  });

  it('returns 401 when auth user is missing', async () => {
    requireEffectiveActorContext.mockRejectedValueOnce(new Error('Unauthorized'));

    const response = await send({ status: 'online' });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ success: false, message: 'Unauthorized' });
  });
});
