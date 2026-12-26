import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChannelAttachmentsVM, MessageVM, ThreadVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { buildMessagesByChannelId } from '@iconicedu/web/lib/messages/builders/message.builder';

export async function buildChannelMessages(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  options: {
    threadsById?: Map<string, ThreadVM>;
    limit?: number;
    profileId?: string;
  } = {},
): Promise<MessageVM[]> {
  return buildMessagesByChannelId(supabase, orgId, channelId, {
    threadsById: options.threadsById,
    limit: options.limit,
    profileId: options.profileId,
  });
}

/**
 * The channel's files and pictures the person may see, from apps/api (ADR-038 phase
 * 5a). As before, a channel whose files can't be listed shows none.
 */
export async function buildChannelAttachments(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  profileId?: string | null,
): Promise<ChannelAttachmentsVM> {
  try {
    const attachments = await createApiClient(supabase).get<ChannelAttachmentsVM>(
      `/channels/${encodeURIComponent(channelId)}/files`,
      { orgId, ...(profileId ? { profileId } : {}) },
      { cache: 'no-store' },
    );
    return { files: attachments?.files ?? [], media: attachments?.media ?? [] };
  } catch {
    return { files: [], media: [] };
  }
}
