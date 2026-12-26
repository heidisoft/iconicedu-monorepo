import { Controller, Param, Post, Req, Res } from '@nestjs/common';
import type { LiveSessionProviderVM } from '@iconicedu/shared-types';
import { handleProviderWebhookChallenge } from '@iconicedu/live-sessions-core';
import { processLiveSessionProviderWebhook } from '@iconicedu/api/lib/live-sessions/provider-webhook';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

type WebhookRequest = {
  rawBody?: Buffer;
  headers: Record<string, string | string[] | undefined>;
};
type WebhookReply = { status(code: number): { json(body: unknown): unknown } };

function isSupportedProvider(value: string): value is LiveSessionProviderVM {
  return value === 'daily' || value === 'zoom' || value === 'jitsi' || value === 'custom';
}

function toHeaders(source: WebhookRequest['headers']) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string') headers.set(key, value);
    else if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
  }
  return headers;
}

/**
 * Live-session provider webhooks (ADR-038 phase 2). Public: the provider's
 * signature over the exact request bytes is the credential, checked before
 * anything is written. Providers keep posting to the web URL, which relays here.
 */
@Controller('live-session-webhooks')
export class LiveSessionWebhooksController {
  @Post(':provider')
  async receive(
    @Param('provider') provider: string,
    @Req() req: WebhookRequest,
    @Res() res: WebhookReply,
  ) {
    if (!isSupportedProvider(provider)) {
      return res.status(404).json({ success: false, error: 'Unsupported provider' });
    }
    if (!req.rawBody?.length) {
      return res.status(400).json({ success: false, error: 'Missing webhook body' });
    }
    const body = req.rawBody.toString('utf8');
    try {
      // Some providers (Zoom) send a one-time, unsigned handshake before any events.
      const challenge = handleProviderWebhookChallenge(
        provider,
        JSON.parse(body) as Record<string, unknown>,
      );
      if (challenge) return res.status(200).json(challenge);

      const result = await processLiveSessionProviderWebhook({
        supabase: createSupabaseServiceClient(),
        provider,
        headers: toHeaders(req.headers),
        body,
      });
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to process live session webhook';
      return res
        .status(message.includes('signature') ? 401 : 500)
        .json({ success: false, error: message });
    }
  }
}
