/* global Deno, Response */

import { startRun } from '../_shared/request-log.ts';

// Thin bridge: queue claiming and all domain behavior are owned by apps/api.
Deno.serve(async () => {
  const run = startRun('schedule-reconciliation-dispatch');
  try {
    const apiUrl = Deno.env.get('EVENTS_DISPATCH_URL')?.trim();
    const token = Deno.env.get('INTERNAL_EVENTS_TOKEN')?.trim();
    if (!apiUrl || !token) throw new Error('Missing dispatch URL or internal token');
    const url = new URL('/internal/schedule-reconciliation/dispatch', apiUrl);
    const positiveInt = (key: string, fallback: number) => {
      const value = Number(Deno.env.get(key));
      return Number.isInteger(value) && value > 0 ? value : fallback;
    };
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-request-id': run.requestId,
      },
      body: JSON.stringify({
        limit: positiveInt('SCHEDULE_RECONCILIATION_DISPATCH_LIMIT', 100),
        leaseSeconds: positiveInt('SCHEDULE_RECONCILIATION_DISPATCH_LEASE_SECONDS', 120),
        leaseOwner: 'schedule-reconciliation-edge-cron',
      }),
    });
    if (!response.ok) {
      run.log('error', 'schedule-reconciliation_dispatch.failed', {
        status: response.status,
      });
      return Response.json({ ok: false, status: response.status }, { status: 502 });
    }
    const result = await response.json();
    run.log('info', 'schedule-reconciliation_dispatch.completed', result);
    return Response.json({ ok: true, result });
  } catch (error) {
    run.log(
      'error',
      'schedule-reconciliation_dispatch.failed',
      error instanceof Error ? error.message : String(error),
    );
    return Response.json({ ok: false }, { status: 500 });
  }
});
