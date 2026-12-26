import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

export type MessageSavedInput = { orgId: string; profileId: string; isSaved: boolean };

/**
 * Saves or unsaves a message for one profile. The caller must be able to act
 * as that profile, and the profile must be in the message's channel. The
 * writes go through the caller's own session, so row-level security on
 * message_saves still applies.
 */
export async function setMessageSaved(
  authUserId: string,
  accessToken: string,
  messageId: string,
  body: MessageSavedInput,
) {
  if (!body.orgId || !body.profileId) {
    throw new BadRequestException('orgId and profileId are required');
  }
  if (typeof body.isSaved !== 'boolean') {
    throw new BadRequestException('isSaved is required');
  }

  const actor = await resolveActingProfile({
    supabase: createSupabaseServiceClient(),
    authUserId,
    orgId: body.orgId,
    profileId: body.profileId,
  });
  const profileId = actor.profile.id;
  const supabase = createSupabaseSessionClient(accessToken);

  const { data: message, error: messageError } = await supabase
    .from('messages')
    .select('id, org_id, channel_id')
    .eq('id', messageId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string; org_id: string; channel_id: string }>();
  if (messageError) throw new InternalServerErrorException(messageError.message);
  if (!message || message.org_id !== body.orgId) {
    throw new NotFoundException('Message not found');
  }

  const { data: membership, error: membershipError } = await supabase
    .from('channel_members')
    .select('id')
    .eq('org_id', body.orgId)
    .eq('channel_id', message.channel_id)
    .eq('profile_id', profileId)
    .is('deleted_at', null)
    .maybeSingle<{ id: string }>();
  if (membershipError) throw new InternalServerErrorException(membershipError.message);
  if (!membership) throw new ForbiddenException('Unauthorized');

  const now = new Date().toISOString();
  if (body.isSaved) {
    const { error } = await supabase.from('message_saves').upsert(
      {
        org_id: body.orgId,
        message_id: messageId,
        channel_id: message.channel_id,
        profile_id: profileId,
        created_at: now,
        created_by: profileId,
        updated_at: now,
        updated_by: profileId,
        deleted_at: null,
        deleted_by: null,
      },
      { onConflict: 'org_id,message_id,profile_id' },
    );
    if (error) throw new InternalServerErrorException(error.message);
    return { success: true };
  }

  const { error } = await supabase
    .from('message_saves')
    .update({
      deleted_at: now,
      deleted_by: profileId,
      updated_at: now,
      updated_by: profileId,
    })
    .eq('org_id', body.orgId)
    .eq('message_id', messageId)
    .eq('profile_id', profileId)
    .is('deleted_at', null);
  if (error) throw new InternalServerErrorException(error.message);
  return { success: true };
}
