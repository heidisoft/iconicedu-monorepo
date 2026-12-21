import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  MessageAcknowledgementsVM,
  MessageNoticeVM,
  MessageVM,
} from '@iconicedu/shared-types';
import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { assertConversationAccess } from '@iconicedu/api/lib/conversations/conversation-access';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';

/*
 * "I've read this" on announcements (ADR-028 §8). Confirmations are readable only with
 * the service role: each person learns only whether they confirmed and how many have,
 * and the poster or a moderator sees who.
 */

type Actor = { orgId: string; profileId: string };

/** Urgent and "please confirm" are for announcements, and never for a reply. */
export function noticeProblem(input: {
  urgent?: boolean;
  askAcknowledgement?: boolean;
  channelPurpose: string | null | undefined;
  isReply: boolean;
}): string | null {
  if (!input.urgent && !input.askAcknowledgement) return null;
  if (input.channelPurpose !== 'announcements') {
    return 'Only announcements can be urgent or ask people to confirm they read them';
  }
  if (input.isReply) {
    return 'A reply can’t be urgent or ask people to confirm they read it';
  }
  return null;
}

/**
 * Refuses an urgent or "please confirm" post while enable-announcement-tools is off.
 * What was already posted keeps working.
 */
export async function assertNoticeAllowed(
  input: Parameters<typeof noticeProblem>[0] & { profileId: string },
): Promise<void> {
  const problem = noticeProblem(input);
  if (problem) throw new BadRequestException(problem);
  if (!input.urgent && !input.askAcknowledgement) return;
  const enabled = await evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableAnnouncementTools,
    distinctId: input.profileId,
  });
  if (!enabled) {
    throw new ForbiddenException('Urgent announcements are not available yet.');
  }
}

/** Fills in who confirmed, for the messages that ask. */
export async function withAcknowledgements(
  supabase: SupabaseServiceClient,
  messages: MessageVM[],
  profileId: string,
): Promise<MessageVM[]> {
  const asking = messages
    .filter((message) => message.notice?.asksAcknowledgement)
    .map((message) => message.ids.id);
  if (!asking.length) return messages;
  const { data, error } = await supabase
    .from('message_acknowledgements')
    .select('message_id, profile_id')
    .in('message_id', asking)
    .returns<Array<{ message_id: string; profile_id: string }>>();
  if (error) throw new InternalServerErrorException(error.message);
  const counts = new Map<string, number>();
  const mine = new Set<string>();
  for (const row of data ?? []) {
    counts.set(row.message_id, (counts.get(row.message_id) ?? 0) + 1);
    if (row.profile_id === profileId) mine.add(row.message_id);
  }
  return messages.map((message) => {
    if (!message.notice?.asksAcknowledgement) return message;
    const notice: MessageNoticeVM = {
      ...message.notice,
      acknowledgedByMe: mine.has(message.ids.id),
      acknowledgedCount: counts.get(message.ids.id) ?? 0,
    };
    return { ...message, notice } as MessageVM;
  });
}

async function loadAsking(
  supabase: SupabaseServiceClient,
  authUserId: string,
  messageId: string,
  actor: Actor,
) {
  const acting = await resolveActingProfile({
    supabase,
    authUserId,
    orgId: actor.orgId,
    profileId: actor.profileId,
  });
  const { data: message, error } = await supabase
    .from('messages')
    .select('id, channel_id, sender_profile_id, asks_acknowledgement')
    .eq('id', messageId)
    .eq('org_id', actor.orgId)
    .is('deleted_at', null)
    .maybeSingle<{
      id: string;
      channel_id: string;
      sender_profile_id: string;
      asks_acknowledgement: boolean;
    }>();
  if (error) throw new InternalServerErrorException(error.message);
  if (!message) throw new NotFoundException('Message not found');
  const access = await assertConversationAccess(
    {
      supabase,
      orgId: actor.orgId,
      channelId: message.channel_id,
      authUserId,
      profileId: acting.profile.id,
    },
    'read',
  );
  if (!message.asks_acknowledgement) {
    throw new BadRequestException('This message doesn’t ask to be confirmed');
  }
  return { message, access, profileId: acting.profile.id };
}

/** Confirms, or takes back a confirmation. Only members confirm, never observers. */
export async function setAcknowledgement(
  authUserId: string,
  messageId: string,
  body: Actor & { acknowledged: boolean },
): Promise<{ acknowledged: boolean }> {
  if (typeof body.acknowledged !== 'boolean') {
    throw new BadRequestException('acknowledged is required');
  }
  const supabase = createSupabaseServiceClient();
  const { access, profileId } = await loadAsking(supabase, authUserId, messageId, body);
  if (!access.isMember) {
    throw new ForbiddenException('Only members of the channel confirm they read it');
  }
  const { error } = body.acknowledged
    ? await supabase
        .from('message_acknowledgements')
        .upsert(
          { org_id: body.orgId, message_id: messageId, profile_id: profileId },
          { onConflict: 'message_id,profile_id', ignoreDuplicates: true },
        )
    : await supabase
        .from('message_acknowledgements')
        .delete()
        .eq('message_id', messageId)
        .eq('profile_id', profileId);
  if (error) throw new InternalServerErrorException(error.message);
  return { acknowledged: body.acknowledged };
}

/** Who confirmed, for the poster and for moderators. */
export async function listAcknowledgements(
  authUserId: string,
  messageId: string,
  actor: Actor,
): Promise<MessageAcknowledgementsVM> {
  const supabase = createSupabaseServiceClient();
  const { message, access, profileId } = await loadAsking(
    supabase,
    authUserId,
    messageId,
    actor,
  );
  if (message.sender_profile_id !== profileId && !access.canModerate) {
    throw new ForbiddenException('Only the person who posted it sees who confirmed');
  }
  const [people, members] = await Promise.all([
    supabase
      .from('message_acknowledgements')
      .select('profile_id, acknowledged_at, profile:profiles!profile_id(display_name)')
      .eq('message_id', messageId)
      .order('acknowledged_at', { ascending: true })
      .returns<
        Array<{
          profile_id: string;
          acknowledged_at: string;
          profile: { display_name: string | null } | null;
        }>
      >(),
    supabase
      .from('channel_members')
      .select('profile_id', { count: 'exact', head: true })
      .eq('org_id', actor.orgId)
      .eq('channel_id', message.channel_id)
      .is('deleted_at', null),
  ]);
  const error = people.error ?? members.error;
  if (error) throw new InternalServerErrorException(error.message);
  return {
    messageId,
    memberCount: members.count ?? 0,
    people: (people.data ?? []).map((row) => ({
      profileId: row.profile_id,
      displayName: row.profile?.display_name ?? 'Someone',
      acknowledgedAt: row.acknowledged_at,
    })),
  };
}
