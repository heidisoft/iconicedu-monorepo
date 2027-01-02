import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  archiveAdminChannel,
  createAdminChannel,
  deleteAdminChannel,
  restoreAdminChannel,
  updateAdminChannel,
} from './channel-writes';

const requireAdminAuthContext = vi.fn();
const api = { post: vi.fn(), patch: vi.fn(), delete: vi.fn() };

vi.mock('@iconicedu/web/lib/admin/_auth-context', () => ({
  requireAdminAuthContext: () => requireAdminAuthContext(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => api }));

describe('admin channel changes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireAdminAuthContext.mockResolvedValue({ supabase: {}, orgId: 'org-1' });
  });

  it('sends every change through apps/api', async () => {
    const payload = { basics: { topic: 'News' } } as never;
    api.post.mockResolvedValueOnce({ channelId: 'channel-1' });
    await expect(createAdminChannel(payload)).resolves.toBe('channel-1');
    await updateAdminChannel('channel-1', payload);
    await archiveAdminChannel('channel-1');
    await restoreAdminChannel('channel-1');
    await deleteAdminChannel('channel-1');

    expect(api.post.mock.calls).toEqual([
      ['/admin/channels/org-1', payload],
      ['/admin/channels/org-1/channel-1/archive', {}],
      ['/admin/channels/org-1/channel-1/restore', {}],
    ]);
    expect(api.patch).toHaveBeenCalledWith('/admin/channels/org-1/channel-1', payload);
    expect(api.delete).toHaveBeenCalledWith('/admin/channels/org-1/channel-1');
  });

  it('sends nothing for someone who is not an admin', async () => {
    requireAdminAuthContext.mockRejectedValue(new Error('Forbidden'));
    await expect(deleteAdminChannel('channel-1')).rejects.toThrow('Forbidden');
    expect(api.delete).not.toHaveBeenCalled();
  });
});
