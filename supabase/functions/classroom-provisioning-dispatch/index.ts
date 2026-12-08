/* global Deno, Response */

// Thin bridge: queue claiming and all domain behavior are owned by apps/api.
Deno.serve(async () => {
  try {
    const apiUrl = Deno.env.get('EVENTS_DISPATCH_URL')?.trim();
    const token = Deno.env.get('INTERNAL_EVENTS_TOKEN')?.trim();
    if (!apiUrl || !token) throw new Error('Missing dispatch URL or internal token');
    const url = new URL('/internal/classroom-provisioning/dispatch', apiUrl);
    const positiveInt = (key: string, fallback: number) => {
      const value = Number(Deno.env.get(key));
      return Number.isInteger(value) && value > 0 ? value : fallback;
    };
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        limit: positiveInt('CLASSROOM_PROVISIONING_DISPATCH_LIMIT', 20),
        leaseSeconds: positiveInt('CLASSROOM_PROVISIONING_DISPATCH_LEASE_SECONDS', 300),
        leaseOwner: 'classroom-provisioning-edge-cron',
      }),
    });
    if (!response.ok) {
      console.error('classroom-provisioning_dispatch.failed', {
        status: response.status,
      });
      return Response.json({ ok: false, status: response.status }, { status: 502 });
    }
    const result = await response.json();
    console.log('classroom-provisioning_dispatch.completed', result);
    return Response.json({ ok: true, result });
  } catch (error) {
    console.error(
      'classroom-provisioning_dispatch.failed',
      error instanceof Error ? error.message : String(error),
    );
    return Response.json({ ok: false }, { status: 500 });
  }
});
