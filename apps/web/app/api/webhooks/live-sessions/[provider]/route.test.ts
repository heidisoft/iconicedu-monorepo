import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@iconicedu/web/app/api/webhooks/live-sessions/[provider]/route';

const relayToApi = vi.fn();
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  relayToApi: (...args: unknown[]) => relayToApi(...args),
}));

const send = (provider: string, body: string, headers: Record<string, string> = {}) =>
  POST(
    new Request(`http://localhost/api/webhooks/live-sessions/${provider}`, {
      method: 'POST',
      headers,
      body,
    }),
    { params: Promise.resolve({ provider }) },
  );

/**
 * The provider-facing answers (404, the Zoom handshake, 401 for a bad signature)
 * are pinned in apps/api's live-session-webhooks.controller.spec.ts. This route
 * only has to relay them without changing a byte.
 */
describe('POST /api/webhooks/live-sessions/[provider]', () => {
  beforeEach(() => vi.clearAllMocks());

  it('relays the exact body and headers to apps/api', async () => {
    relayToApi.mockResolvedValue(
      new Response(JSON.stringify({ success: true, processed: 2 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const raw = '{"type":"meeting.started",  "spaced": true}';

    const response = await send('daily', raw, { 'x-webhook-signature': 'abc' });

    const [path, input] = relayToApi.mock.calls[0] as [
      string,
      { body: string; headers: Headers },
    ];
    expect(path).toBe('/live-session-webhooks/daily');
    expect(input.body).toBe(raw);
    expect(input.headers.get('x-webhook-signature')).toBe('abc');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, processed: 2 });
  });

  it('passes the API’s refusals back unchanged', async () => {
    for (const [status, body] of [
      [404, { success: false, error: 'Unsupported provider' }],
      [401, { success: false, error: 'Invalid webhook signature' }],
    ] as const) {
      relayToApi.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
      const response = await send('daily', '{}');
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual(body);
    }
  });

  it('answers 500 when apps/api cannot be reached, so the provider retries', async () => {
    relayToApi.mockRejectedValueOnce(new Error('fetch failed'));
    const response = await send('daily', '{}');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: 'fetch failed' });
  });
});
