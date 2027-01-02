import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import {
  assertConversationAccess,
  type ConversationAction,
} from '@iconicedu/api/lib/conversations/conversation-access';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

export type ReactionInput = {
  orgId: string;
  messageId: string;
  emoji: string;
  accountId: string;
  profileId: string;
};

@Injectable()
export class ReactionsService {
  async add(authUserId: string, accessToken: string, body: ReactionInput) {
    const supabase = createSupabaseServiceClient();
    await this.assertMayReact(supabase, authUserId, accessToken, body, 'react');

    const { data: added, error } = await supabase
      .from('message_reactions')
      .upsert(
        {
          org_id: body.orgId,
          message_id: body.messageId,
          account_id: body.accountId,
          emoji: body.emoji,
        },
        { onConflict: 'org_id,message_id,account_id,emoji', ignoreDuplicates: true },
      )
      .select('id');
    if (error) throw new InternalServerErrorException(error.message);
    if (!added?.length) return { success: true, alreadyExisted: true };

    await this.refreshCount(supabase, body);
    return { success: true };
  }

  async remove(authUserId: string, accessToken: string, body: ReactionInput) {
    const supabase = createSupabaseServiceClient();
    await this.assertMayReact(supabase, authUserId, accessToken, body, 'change-own');

    const { error } = await supabase
      .from('message_reactions')
      .delete()
      .eq('org_id', body.orgId)
      .eq('message_id', body.messageId)
      .eq('account_id', body.accountId)
      .eq('emoji', body.emoji);
    if (error) throw new InternalServerErrorException(error.message);

    await this.refreshCount(supabase, body);
    return { success: true };
  }

  /**
   * Adds the caller's reaction, or takes it back when they already made it.
   * Checks the account before reading so nobody learns another's reactions.
   */
  async toggle(authUserId: string, accessToken: string, body: ReactionInput) {
    if (!body.emoji?.trim()) throw new BadRequestException('Emoji is required');
    const supabase = createSupabaseServiceClient();
    const actor = await resolveActingProfile({
      supabase,
      authUserId,
      orgId: body.orgId,
      profileId: body.profileId,
    });
    if (body.accountId !== actor.accountId) {
      throw new ForbiddenException('You can only react as yourself');
    }
    const { data: existing, error } = await supabase
      .from('message_reactions')
      .select('id')
      .eq('org_id', body.orgId)
      .eq('message_id', body.messageId)
      .eq('account_id', body.accountId)
      .eq('emoji', body.emoji)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException(error.message);

    if (existing?.id) {
      await this.remove(authUserId, accessToken, body);
      return { success: true, reacted: false };
    }
    await this.add(authUserId, accessToken, body);
    return { success: true, reacted: true };
  }

  /**
   * The writes use the service role, so everything row-level security used to check is
   * checked here: the caller's own active account, a message they are in the audience of
   * (an observer can read it, but is not), and a conversation where they may react. Taking
   * a reaction back works even after reactions are switched off.
   */
  private async assertMayReact(
    supabase: SupabaseServiceClient,
    authUserId: string,
    accessToken: string,
    body: ReactionInput,
    action: ConversationAction,
  ) {
    if (!body.emoji?.trim()) throw new BadRequestException('Emoji is required');
    const actor = await resolveActingProfile({
      supabase,
      authUserId,
      orgId: body.orgId,
      profileId: body.profileId,
    });
    if (body.accountId !== actor.accountId) {
      throw new ForbiddenException('You can only react as yourself');
    }

    const { data: message, error } = await supabase
      .from('messages')
      .select('id, channel_id')
      .eq('org_id', body.orgId)
      .eq('id', body.messageId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string; channel_id: string | null }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!message?.channel_id) throw new NotFoundException('Message not found');

    const { data: inAudience, error: audienceError } = await createSupabaseSessionClient(
      accessToken,
    ).rpc('can_access_message', { _message_id: body.messageId });
    if (audienceError) throw new InternalServerErrorException(audienceError.message);
    if (inAudience !== true) {
      throw new ForbiddenException('Only people in this conversation can react');
    }
    await assertConversationAccess(
      {
        supabase,
        orgId: body.orgId,
        channelId: message.channel_id,
        authUserId,
        profileId: body.profileId,
      },
      action,
    );
  }

  /** Counted from the reactions themselves, so two people at once cannot skew it. */
  private async refreshCount(supabase: SupabaseServiceClient, body: ReactionInput) {
    const { count, error } = await supabase
      .from('message_reactions')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', body.orgId)
      .eq('message_id', body.messageId)
      .eq('emoji', body.emoji)
      .is('deleted_at', null);
    if (error) throw new InternalServerErrorException(error.message);

    const { error: saveError } = count
      ? await supabase.from('message_reaction_counts').upsert(
          {
            org_id: body.orgId,
            message_id: body.messageId,
            emoji: body.emoji,
            count,
            deleted_at: null,
          },
          { onConflict: 'org_id,message_id,emoji' },
        )
      : await supabase
          .from('message_reaction_counts')
          .delete()
          .eq('org_id', body.orgId)
          .eq('message_id', body.messageId)
          .eq('emoji', body.emoji);
    if (saveError) throw new InternalServerErrorException(saveError.message);
  }
}
