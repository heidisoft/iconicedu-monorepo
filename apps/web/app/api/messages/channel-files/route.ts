import { NextResponse } from 'next/server';

import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { buildChannelAttachments } from '@iconicedu/web/lib/messages/builders/channel-messages.builder';
import { requireEffectiveActorContext } from '@iconicedu/web/lib/family-view/actor-context';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const channelId = searchParams.get('channelId');

  if (!channelId) {
    return NextResponse.json(
      { success: false, message: 'channelId is required' },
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

  // apps/api leaves out files of messages the person may not read (ADR-038 phase 5a).
  const { files } = await buildChannelAttachments(
    supabase,
    actor.account.org_id,
    channelId,
    actor.profile.id,
  );
  return NextResponse.json({ success: true, files });
}
