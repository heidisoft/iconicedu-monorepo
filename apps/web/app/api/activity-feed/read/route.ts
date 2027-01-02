import { NextResponse } from 'next/server';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { requireEffectiveActorContext } from '@iconicedu/web/lib/family-view/actor-context';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  let actor;
  try {
    actor = await requireEffectiveActorContext(supabase);
  } catch (error) {
    if (error instanceof Error && error.message === 'Account not found') {
      return NextResponse.json({ error: 'Account not found' }, { status: 404 });
    }
    throw error;
  }

  if (!actor) {
    return NextResponse.json({ error: 'Account not found' }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? body?.ids.filter(
        (id): id is string => typeof id === 'string' && id.length > 0 && isUuid(id),
      )
    : [];

  if (!ids.length) {
    return NextResponse.json({ updated: 0 });
  }

  const idsToUpdate = Array.from(new Set(ids));
  if (!idsToUpdate.length) {
    return NextResponse.json({ updated: 0 });
  }

  // apps/api marks them with the reader's session, so row-level security decides (ADR-038).
  try {
    await createApiClient(supabase).post('/activity-feed/read', {
      orgId: actor.account.org_id,
      profileId: actor.profile.id,
      ids: idsToUpdate,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unable to mark as read' },
      { status: 500 },
    );
  }

  return NextResponse.json({ updated: idsToUpdate.length });
}
