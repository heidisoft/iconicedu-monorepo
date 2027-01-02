import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ApiHttpError: (
    await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()
  ).ApiHttpError,
  createPublicApiClient: () => ({ post }),
}));

import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { POST } from './route';

const request = (body: unknown) =>
  new Request('http://localhost/api/accounts/login-eligibility', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('POST /api/accounts/login-eligibility', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('passes the question to apps/api and its answer back', async () => {
    post.mockResolvedValue({
      eligible: false,
      reason: 'signup_required',
      message: 'Use Get started.',
    });
    const response = await POST(request({ orgSlug: 'alpha', email: 'a@b.co' }));
    expect(post).toHaveBeenCalledWith('/accounts/login-eligibility', {
      orgSlug: 'alpha',
      email: 'a@b.co',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      eligible: false,
      reason: 'signup_required',
      message: 'Use Get started.',
    });
  });

  it('keeps the API’s status for a bad request or unknown workspace', async () => {
    post.mockRejectedValue(new ApiHttpError(404, 'Organization not found.'));
    const response = await POST(request({ orgSlug: 'nope', email: 'a@b.co' }));
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      eligible: false,
      message: 'Organization not found.',
    });
  });

  it('answers 500 when the API cannot be reached', async () => {
    post.mockRejectedValue(new Error('offline'));
    const response = await POST(request({ orgSlug: 'alpha', email: 'a@b.co' }));
    expect(response.status).toBe(500);
  });
});
