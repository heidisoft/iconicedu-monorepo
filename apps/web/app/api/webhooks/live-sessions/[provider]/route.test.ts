import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@iconicedu/web/app/api/webhooks/live-sessions/[provider]/route';

const processWebhook = vi.fn();
vi.mock('@iconicedu/web/lib/live-sessions/service', () => ({
  processLiveSessionProviderWebhook: (...args: unknown[]) => processWebhook(...args),
}));
vi.mock('@iconicedu/web/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({}),
}));

const send = (provider: string, body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`http://localhost/api/webhooks/live-sessions/${provider}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ provider }) },
  );

/** Characterization (ADR-038 phase 2): what the provider sees from this URL. */
describe('POST /api/webhooks/live-sessions/[provider]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    processWebhook.mockResolvedValue({ processed: 2 });
  });

  it('refuses a provider it does not support', async () => {
    const response = await send('skype', {});
    expect(response.status).toBe(404);
    expect(processWebhook).not.toHaveBeenCalled();
  });

  it('answers the Zoom URL validation handshake without processing events', async () => {
    vi.stubEnv('ZOOM_WEBHOOK_SECRET_TOKEN', 'test-zoom-token');
    const response = await send('zoom', {
      event: 'endpoint.url_validation',
      payload: { plainToken: 'plain' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      plainToken: 'plain',
      encryptedToken: expect.any(String),
    });
    expect(processWebhook).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('passes the raw body and headers on, and reports how many events it processed', async () => {
    const response = await send('daily', { type: 'meeting.started' }, { 'x-sig': 'abc' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, processed: 2 });
    const [input] = processWebhook.mock.calls[0] as [
      { provider: string; body: string; headers: Headers },
    ];
    expect(input.provider).toBe('daily');
    expect(input.body).toBe(JSON.stringify({ type: 'meeting.started' }));
    expect(input.headers.get('x-sig')).toBe('abc');
  });

  it('answers 401 for a bad signature and 500 for anything else', async () => {
    processWebhook.mockRejectedValueOnce(new Error('Invalid webhook signature'));
    expect((await send('daily', {})).status).toBe(401);

    processWebhook.mockRejectedValueOnce(new Error('database down'));
    const response = await send('daily', {});
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ success: false, error: 'database down' });
  });
});
