import { NextResponse } from 'next/server';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { requireEffectiveActorContext } from '@iconicedu/web/lib/family-view/actor-context';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import type { PresenceConnectionStatus } from '@iconicedu/web/lib/presence/status';

type PresenceBody = {
  status?: PresenceConnectionStatus;
  stateText?: string | null;
  stateEmoji?: string | null;
  stateExpiresAt?: string | null;
  clearState?: boolean;
};

const VALID_STATUS: ReadonlySet<PresenceConnectionStatus> = new Set([
  'online',
  'away',
  'offline',
]);

function parsePresenceBody(rawBody: string | null): PresenceBody | null {
  if (!rawBody?.trim()) {
    return {};
  }
  try {
    return JSON.parse(rawBody) as PresenceBody;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const rawBody = await request.text().catch(() => null);
  const body = parsePresenceBody(rawBody);

  if (!body) {
    return NextResponse.json(
      { success: false, message: 'Invalid JSON body' },
      { status: 400 },
    );
  }

  const status: PresenceConnectionStatus = VALID_STATUS.has(body.status ?? 'online')
    ? (body.status ?? 'online')
    : 'online';
  const supabase = await createSupabaseServerClient();
  let actor;
  try {
    actor = await requireEffectiveActorContext(supabase);
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json(
        { success: false, message: 'Unauthorized' },
        { status: 401 },
      );
    }
    if (error instanceof Error && error.message === 'Account not found') {
      return NextResponse.json(
        { success: false, message: 'Account not found' },
        { status: 404 },
      );
    }
    throw error;
  }

  if (!actor) {
    return NextResponse.json(
      { success: false, message: 'Unauthorized' },
      { status: 401 },
    );
  }

  // apps/api writes it (ADR-038). This route stays because the page-close beacon can't
  // send a token; it forwards the custom-status keys only when the body has them.
  const forwarded: Record<string, unknown> = {
    orgId: actor.account.org_id,
    profileId: actor.profile.id,
    status,
  };
  if (body.clearState === true) forwarded.clearState = true;
  for (const key of ['stateText', 'stateEmoji', 'stateExpiresAt'] as const) {
    if (Object.prototype.hasOwnProperty.call(body, key)) forwarded[key] = body[key];
  }

  try {
    await createApiClient(supabase).post('/presence', forwarded);
  } catch (error) {
    const status = error instanceof ApiHttpError ? error.status : 500;
    return NextResponse.json(
      {
        success: false,
        message: error instanceof Error ? error.message : 'Unable to update status',
      },
      { status: status >= 400 && status < 600 ? status : 500 },
    );
  }

  return NextResponse.json({ success: true });
}
