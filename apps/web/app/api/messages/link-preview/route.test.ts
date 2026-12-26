import { describe, expect, it, vi } from 'vitest';

import { GET } from '@iconicedu/web/app/api/messages/link-preview/route';

vi.mock('server-only', () => ({}));

const fetchLinkPreviewMetadata = vi.fn();
const isSafeLinkPreviewUrl = vi.fn();

vi.mock('@iconicedu/web/lib/messages/link-preview', () => ({
  fetchLinkPreviewMetadata: (...args: unknown[]) => fetchLinkPreviewMetadata(...args),
  isSafeLinkPreviewUrl: (...args: unknown[]) => isSafeLinkPreviewUrl(...args),
}));

describe('GET /api/messages/link-preview', () => {
  it('returns 400 when url is missing', async () => {
    const response = await GET(
      new Request('https://app.iconicedu.test/api/messages/link-preview'),
    );

    expect(response.status).toBe(400);
  });

  it('returns fetched metadata for a valid url', async () => {
    isSafeLinkPreviewUrl.mockReturnValueOnce(true);
    fetchLinkPreviewMetadata.mockResolvedValueOnce({
      url: 'https://example.com/post',
      title: 'Example Post',
      description: 'Preview description',
      siteName: 'Example',
    });

    const response = await GET(
      new Request(
        'https://app.iconicedu.test/api/messages/link-preview?url=https%3A%2F%2Fexample.com%2Fpost',
      ),
    );

    expect(response.status).toBe(200);
    // Checked DNS, and a connection pinned to the checked address.
    expect(fetchLinkPreviewMetadata).toHaveBeenCalledWith('https://example.com/post', {
      resolveHost: expect.any(Function),
      fetchFrom: expect.any(Function),
    });
    await expect(response.json()).resolves.toEqual({
      success: true,
      data: {
        url: 'https://example.com/post',
        title: 'Example Post',
        description: 'Preview description',
        siteName: 'Example',
      },
    });
  });

  it('returns 400 for blocked urls', async () => {
    isSafeLinkPreviewUrl.mockReturnValueOnce(false);

    const response = await GET(
      new Request(
        'https://app.iconicedu.test/api/messages/link-preview?url=http%3A%2F%2F127.0.0.1%2Fprivate',
      ),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      success: false,
      message: 'url is not allowed',
    });
  });
});
