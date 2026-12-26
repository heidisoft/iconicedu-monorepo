import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));
vi.mock('@iconicedu/web/lib/messages/builders/message.builder', () => ({
  buildMessagesByChannelId: vi.fn(),
}));

import { buildChannelAttachments } from '@iconicedu/web/lib/messages/builders/channel-messages.builder';

describe('buildChannelAttachments', () => {
  beforeEach(() => {
    get.mockReset();
  });

  it('asks apps/api for the files the person may see (ADR-038 5a)', async () => {
    const attachments = {
      files: [{ ids: { id: 'file-1' }, name: 'notes.pdf' }],
      media: [{ ids: { id: 'media-1' }, type: 'image' }],
    };
    get.mockResolvedValueOnce(attachments);

    await expect(
      buildChannelAttachments({} as never, 'org-1', 'channel-1', 'profile-1'),
    ).resolves.toEqual(attachments);
    expect(get).toHaveBeenCalledWith(
      '/channels/channel-1/files',
      { orgId: 'org-1', profileId: 'profile-1' },
      { cache: 'no-store' },
    );
  });

  it('shows no files when apps/api cannot list them', async () => {
    get.mockRejectedValueOnce(new Error('offline'));
    await expect(
      buildChannelAttachments({} as never, 'org-1', 'channel-1'),
    ).resolves.toEqual({ files: [], media: [] });
  });
});
