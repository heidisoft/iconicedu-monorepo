/* global Deno, Response, crypto */

import { startRun } from '../_shared/request-log.ts';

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
  return Number.isFinite(value) ? value : undefined;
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

Deno.serve(async () => {
  const run = startRun('events-dispatch');
  const startedAt = Date.now();

  try {
    const dispatchUrl = requireEnv('EVENTS_DISPATCH_URL');
    const internalToken = requireEnv('INTERNAL_EVENTS_TOKEN');
    const limit = asOptionalInt('EVENTS_DISPATCH_LIMIT');
    const leaseSeconds = asOptionalInt('EVENTS_DISPATCH_LEASE_SECONDS');
    const leaseOwner =
      asOptionalString('EVENTS_DISPATCH_LEASE_OWNER') ?? 'supabase-edge-cron';

    run.log('info', 'events_dispatch.started', {
      dispatchUrl,
      limit: limit ?? null,
      leaseSeconds: leaseSeconds ?? null,
      leaseOwner,
    });

    const response = await fetch(dispatchUrl, {
      method: 'POST',
      headers: {
        ...jsonHeaders,
        Authorization: `Bearer ${internalToken}`,
        'x-request-id': run.requestId,
      },
      body: JSON.stringify({ limit, leaseSeconds, leaseOwner }),
    });

    const text = await response.text();
    if (!response.ok) {
      run.log('warn', 'events_dispatch.failed_upstream', {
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

    run.log('info', 'events_dispatch.succeeded', {
      status: response.status,
      durationMs: Date.now() - startedAt,
    });

    return new Response(
      JSON.stringify({
        ok: true,
        status: response.status,
        body: parseJsonOrRaw(text),
      }),
      { headers: jsonHeaders },
    );
  } catch (error) {
    run.log('error', 'events_dispatch.exception', {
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
