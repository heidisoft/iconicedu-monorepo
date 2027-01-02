import { NextResponse } from 'next/server';

import { relayToApi } from '@iconicedu/web/lib/api/http-client';

/**
 * Live-session providers (Daily, Zoom) post here; apps/api checks the signature
 * and records the events (ADR-038 phase 2). This URL stays so no provider has to
 * be reconfigured: it relays the exact bytes and headers, and the API's answer.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ provider: string }> },
) {
  try {
    const { provider } = await context.params;
    const response = await relayToApi(
      `/live-session-webhooks/${encodeURIComponent(provider)}`,
      { body: await request.text(), headers: request.headers },
    );
    return new NextResponse(await response.text(), {
      status: response.status,
      headers: {
        'content-type': response.headers.get('content-type') ?? 'application/json',
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to process live session webhook';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
