import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@iconicedu/web/app/api/messages/channel-files/route';
import { resolveAppUrl } from '@iconicedu/web/lib/config/app-url';

const buildChannelAttachments = vi.fn();
const requireEffectiveActorContext = vi.fn();
const supabase = { from: vi.fn() };
const APP_URL = resolveAppUrl();

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => supabase),
}));

vi.mock('@iconicedu/web/lib/family-view/actor-context', () => ({
  requireEffectiveActorContext: (...args: unknown[]) =>
    requireEffectiveActorContext(...args),
}));

vi.mock('@iconicedu/web/lib/messages/builders/channel-messages.builder', () => ({
  buildChannelAttachments: (...args: unknown[]) => buildChannelAttachments(...args),
}));

const FILE = {
  ids: { id: 'file-1', orgId: 'org-1', channelId: 'channel-1' },
  messageId: 'message-1',
  kind: 'file',
  url: 'https://example.com/file-1.pdf',
  name: 'Worksheet.pdf',
  createdAt: '2026-02-22T10:00:00.000Z',
};

describe('GET /api/messages/channel-files', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireEffectiveActorContext.mockResolvedValue({
      account: { id: 'account-1', org_id: 'org-1' },
      profile: { id: 'profile-1' },
    });
  });

  it('returns 400 when channelId is missing', async () => {
    const response = await GET(new Request(`${APP_URL}/api/messages/channel-files`));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      message: 'channelId is required',
    });
  });

  it('returns the files apps/api says the person may see', async () => {
    buildChannelAttachments.mockResolvedValueOnce({ files: [FILE], media: [] });

    const response = await GET(
      new Request(`${APP_URL}/api/messages/channel-files?channelId=channel-1`),
    );

    expect(buildChannelAttachments).toHaveBeenCalledWith(
      supabase,
      'org-1',
      'channel-1',
      'profile-1',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, files: [FILE] });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('returns 404 when the person has no account here', async () => {
    requireEffectiveActorContext.mockRejectedValueOnce(new Error('Account not found'));

    const response = await GET(
      new Request(`${APP_URL}/api/messages/channel-files?channelId=channel-1`),
    );
    expect(response.status).toBe(404);
  });
});
