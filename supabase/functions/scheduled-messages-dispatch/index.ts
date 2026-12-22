/* global Deno, Response, crypto */

import { startRun } from '../_shared/request-log.ts';

// Supabase Edge Function: scheduled-messages-dispatch
// Triggers the API-owned scheduled-message dispatcher endpoint.
//
// This function must stay a thin HTTP bridge. The per-minute cron should
// only ask apps/api to claim due rows from scheduled_messages and send
// them. Do not read/write scheduled_messages from this function.

const jsonHeaders = { 'Content-Type': 'application/json' };

function requireEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function asOptionalInt(name: string): number | undefined {
  const raw = Deno.env.get(name)?.trim();
  if (!raw) return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return undefined;
  return value;
}

function asOptionalString(name: string): string | undefined {
  const value = Deno.env.get(name)?.trim();
  return value ? value : undefined;
}

function toErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function parseJsonOrRaw(body: string) {
  if (!body) return null;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function requireApiDispatchUrl(): string {
  const dispatchUrl = requireEnv('SCHEDULED_MESSAGES_DISPATCH_URL');
  const url = new URL(dispatchUrl);

  if (url.pathname !== '/internal/scheduled-messages/dispatch') {
    throw new Error(
      'SCHEDULED_MESSAGES_DISPATCH_URL must target apps/api /internal/scheduled-messages/dispatch',
    );
  }

  return url.toString();
}

Deno.serve(async () => {
  const run = startRun('scheduled-messages-dispatch');
  const startedAt = Date.now();
  try {
    const dispatchUrl = requireApiDispatchUrl();
    const internalToken = requireEnv('INTERNAL_REMINDERS_TOKEN');
    const limit = asOptionalInt('SCHEDULED_MESSAGES_DISPATCH_LIMIT');
    const leaseSeconds = asOptionalInt('SCHEDULED_MESSAGES_DISPATCH_LEASE_SECONDS');
    const leaseOwner =
      asOptionalString('SCHEDULED_MESSAGES_DISPATCH_LEASE_OWNER') ?? 'supabase-edge-cron';

    run.log('info', 'scheduled_messages_dispatch.started', {
      dispatchUrl,
      limit: limit ?? null,
      leaseSeconds: leaseSeconds ?? null,
      leaseOwner,
    });

    const body = {
      limit,
      leaseSeconds,
      leaseOwner,
    };

    const response = await fetch(dispatchUrl, {
      method: 'POST',
      headers: {
        ...jsonHeaders,
        Authorization: `Bearer ${internalToken}`,
        'x-request-id': run.requestId,
      },
      body: JSON.stringify(body),
    });

    const text = await response.text();
    if (!response.ok) {
      run.log('warn', 'scheduled_messages_dispatch.failed_upstream', {
        status: response.status,
        durationMs: Date.now() - startedAt,
      });
      return new Response(
        JSON.stringify({
          ok: false,
          status: response.status,
          error: 'Dispatch endpoint returned non-2xx',
          body: parseJsonOrRaw(text),
        }),
        { status: 500, headers: jsonHeaders },
      );
    }

    const parsedBody = parseJsonOrRaw(text);
    run.log('info', 'scheduled_messages_dispatch.succeeded', {
      status: response.status,
      durationMs: Date.now() - startedAt,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        status: response.status,
        body: parsedBody,
      }),
      { headers: jsonHeaders },
    );
  } catch (error) {
    run.log('error', 'scheduled_messages_dispatch.exception', {
      durationMs: Date.now() - startedAt,
      error: toErrorMessage(error),
    });
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'failed',
        requestId: run.requestId,
      }),
      { status: 500, headers: jsonHeaders },
    );
  }
});
