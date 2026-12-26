import { BadRequestException } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/**
 * Refuses the choice where it would do nothing. Ignoring it would send, as an ordinary
 * message, something the person asked to keep private.
 */
export function assertConfidentialAllowed(input: {
  confidential: boolean | undefined;
  channelPurpose: string | null | undefined;
  isReply: boolean;
}): void {
  if (input.confidential === undefined || input.confidential === false) return;
  if (input.confidential !== true) {
    throw new BadRequestException('confidential must be true or false');
  }
  if (input.channelPurpose !== 'support') {
    throw new BadRequestException('Only a question to support can be confidential.');
  }
  if (input.isReply) {
    throw new BadRequestException(
      'A reply can’t be marked confidential. Ask a new question instead.',
    );
  }
}

/**
 * Whether a support message about to be sent will belong to a confidential request: it is
 * marked so, it replies in one, or it follows one nobody has answered yet. The rules are
 * those of support_track_message(), which decides for real when the message is saved.
 */
export async function joinsConfidentialRequest(input: {
  supabase: SupabaseServiceClient;
  channelId: string;
  senderProfileId: string;
  confidential: boolean | undefined;
  threadParentId: string | null | undefined;
}): Promise<boolean> {
  if (input.confidential) return true;
  if (input.threadParentId) {
    const { data, error } = await input.supabase
      .from('support_request_messages')
      .select('request:support_requests!inner(category)')
      .eq('message_id', input.threadParentId)
      .maybeSingle<{ request: { category: string } }>();
    if (error) throw new Error(error.message);
    return data?.request.category === 'confidential';
  }
  const { data, error } = await input.supabase
    .from('support_requests')
    .select('category')
    .eq('channel_id', input.channelId)
    .eq('requester_profile_id', input.senderProfileId)
    .eq('status', 'new')
    .is('first_response_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ category: string }>();
  if (error) throw new Error(error.message);
  return data?.category === 'confidential';
}
