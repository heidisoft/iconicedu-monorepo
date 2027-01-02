import { LiveSessionWebhooksController } from './live-session-webhooks.controller';
import { processLiveSessionProviderWebhook } from '@iconicedu/api/lib/live-sessions/provider-webhook';

jest.mock('@iconicedu/api/lib/live-sessions/provider-webhook', () => ({
  processLiveSessionProviderWebhook: jest.fn(),
}));
jest.mock('@iconicedu/api/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({ service: true }),
}));

const processWebhook = jest.mocked(processLiveSessionProviderWebhook);

/**
 * The provider-facing contract of the webhook (ADR-038 phase 2): the same
 * answers the web route gave, which now relays this endpoint byte for byte.
 */
function reply() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
  };
  return res;
}

const send = async (
  provider: string,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  const res = reply();
  const raw = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  await new LiveSessionWebhooksController().receive(
    provider,
    { rawBody: raw, headers } as never,
    res as never,
  );
  return res;
};

describe('LiveSessionWebhooksController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    processWebhook.mockResolvedValue({ processed: 2 });
  });

  it('refuses a provider it does not support', async () => {
    const res = await send('skype', {});
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ success: false, error: 'Unsupported provider' });
    expect(processWebhook).not.toHaveBeenCalled();
  });

  it('answers the Zoom URL validation handshake without processing events', async () => {
    const previous = process.env.ZOOM_WEBHOOK_SECRET_TOKEN;
    process.env.ZOOM_WEBHOOK_SECRET_TOKEN = 'test-zoom-token';
    try {
      const res = await send('zoom', {
        event: 'endpoint.url_validation',
        payload: { plainToken: 'plain' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({
        plainToken: 'plain',
        encryptedToken: expect.any(String),
      });
      expect(processWebhook).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.ZOOM_WEBHOOK_SECRET_TOKEN;
      else process.env.ZOOM_WEBHOOK_SECRET_TOKEN = previous;
    }
  });

  it('checks the exact bytes with the service role, and reports how many it processed', async () => {
    const res = await send('daily', { type: 'meeting.started' }, { 'x-sig': 'abc' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, processed: 2 });
    const [input] = processWebhook.mock.calls[0]!;
    expect(input.supabase).toEqual({ service: true });
    expect(input.provider).toBe('daily');
    expect(input.body).toBe(JSON.stringify({ type: 'meeting.started' }));
    expect(input.headers.get('x-sig')).toBe('abc');
  });

  it('answers 401 for a bad signature and 500 for anything else', async () => {
    processWebhook.mockRejectedValueOnce(new Error('Invalid webhook signature'));
    expect((await send('daily', {})).statusCode).toBe(401);

    processWebhook.mockRejectedValueOnce(new Error('database down'));
    const res = await send('daily', {});
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ success: false, error: 'database down' });
  });

  it('refuses a request without a body', async () => {
    const res = await send('daily', undefined);
    expect(res.statusCode).toBe(400);
    expect(processWebhook).not.toHaveBeenCalled();
  });
});
