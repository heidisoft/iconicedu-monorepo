import { NextResponse } from 'next/server';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { createSignedChannelFileUrl } from '@iconicedu/web/lib/messages/queries/file-url.query';
import { requireEffectiveActorContext } from '@iconicedu/web/lib/family-view/actor-context';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const path = searchParams.get('path');

  if (!path) {
    return NextResponse.json(
      { success: false, message: 'path is required' },
      { status: 400 },
    );
  }

  const [orgId, channelId] = path.split('/');
  if (!orgId || !channelId) {
    return NextResponse.json(
      { success: false, message: 'invalid path' },
      { status: 400 },
    );
  }

  const supabase = await createSupabaseServerClient();
  let actor;
  try {
    actor = await requireEffectiveActorContext(supabase);
  } catch (error) {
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
      { success: false, message: 'Account not found' },
      { status: 404 },
    );
  }

  if (actor.account.org_id !== orgId) {
    return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
  }

  // Only members of the channel may fetch its files (apps/api, ADR-038 phase 5a).
  const membership = await createApiClient(supabase)
    .get<{ isMember: boolean }>(
      `/channels/${encodeURIComponent(channelId)}/membership`,
      { orgId, profileId: actor.profile.id },
      { cache: 'no-store' },
    )
    .catch(() => null);

  if (!membership?.isMember) {
    return NextResponse.json({ success: false, message: 'Forbidden' }, { status: 403 });
  }

  const signedUrl = await createSignedChannelFileUrl(supabase, path);
  return NextResponse.redirect(signedUrl);
}
