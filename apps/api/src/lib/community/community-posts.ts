import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  POST_HELD_MESSAGE,
  contentHoldReasons,
  platformFeatureFlagKeys,
  type MessageMentionVM,
  type PostHoldReason,
} from '@iconicedu/shared-types';
import type { ActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { listPermissionHolders } from '@iconicedu/api/lib/org/permission-holders';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { publishCommunityNotice } from './community-notices';

/** More than this many waiting posts from one person helps nobody. */
const MAX_WAITING_POSTS = 5;

/** A refusal the apps already show to the sender, with a reason newer ones act on. */
function refuse(message: string, reason: 'held' | 'slow_mode' | 'community'): never {
  throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', message, reason });
}

function fail(error: { message: string } | null): void {
  if (error) throw new InternalServerErrorException(error.message);
}

export function isCommunityEnabled(distinctId: string): Promise<boolean> {
  return evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableCommunityChannels,
    distinctId,
  });
}

export async function assertCommunityEnabled(distinctId: string): Promise<void> {
  if (!(await isCommunityEnabled(distinctId))) {
    refuse('Community channels are not available yet.', 'community');
  }
}

async function moderatesCommunity(
  supabase: SupabaseServiceClient,
  orgId: string,
  accountId: string,
): Promise<boolean> {
  const access = await resolveAccountAccess(supabase, orgId, { id: accountId });
  return access.permissions.includes('community.moderate');
}

async function postCount(
  supabase: SupabaseServiceClient,
  orgId: string,
  accountId: string,
): Promise<number> {
  const { data, error } = await supabase.rpc('community_post_count', {
    _org_id: orgId,
    _account_id: accountId,
  });
  fail(error);
  return Number(data ?? 0);
}

async function settingsOf(supabase: SupabaseServiceClient, channelId: string) {
  const { data, error } = await supabase
    .from('channels')
    .select('topic, slow_mode_seconds, approval_posts')
    .eq('id', channelId)
    .single<{ topic: string; slow_mode_seconds: number; approval_posts: number }>();
  fail(error);
  return data!;
}

export function waitWords(seconds: number): string {
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/** Files, voice messages and links to files are never shared in a community. */
export function assertFilesAllowed(channelPurpose: string | null | undefined): void {
  if (channelPurpose === 'community') {
    refuse('Files can’t be shared in a community. Describe it in words.', 'community');
  }
}

/**
 * Applies slow mode and holds a post that needs a look first. Returns when it may be
 * posted now; otherwise saves it for a moderator and refuses with what the author should
 * know. Holders of `community.moderate` post straight away.
 */
export async function holdOrAllowCommunityPost(input: {
  supabase: SupabaseServiceClient;
  orgId: string;
  channelId: string;
  accountId: string;
  profile: ActingProfile;
  content: string;
  mentions: MessageMentionVM[];
  threadParentId?: string | null;
  clientMessageId?: string | null;
}): Promise<void> {
  const { supabase, orgId, channelId, accountId, profile } = input;
  await assertCommunityEnabled(profile.id);
  if (input.clientMessageId) {
    // The same send again, after a lost answer.
    const { data, error } = await supabase
      .from('held_posts')
      .select('id')
      .eq('id', input.clientMessageId)
      .eq('author_profile_id', profile.id)
      .maybeSingle<{ id: string }>();
    fail(error);
    if (data) refuse(POST_HELD_MESSAGE, 'held');
  }
  if (await moderatesCommunity(supabase, orgId, accountId)) return;

  const settings = await settingsOf(supabase, channelId);
  if (settings.slow_mode_seconds > 0) {
    const { data: last, error } = await supabase.rpc('last_community_post_at', {
      _channel_id: channelId,
      _account_id: accountId,
    });
    fail(error);
    const waitMs = last
      ? new Date(String(last)).getTime() + settings.slow_mode_seconds * 1000 - Date.now()
      : 0;
    if (waitMs > 0) {
      refuse(
        `Slow mode is on. You can post again in ${waitWords(Math.ceil(waitMs / 1000))}.`,
        'slow_mode',
      );
    }
  }

  const reasons: PostHoldReason[] = contentHoldReasons(input.content);
  if ((await postCount(supabase, orgId, accountId)) < settings.approval_posts) {
    reasons.unshift('new_member');
  }
  if (!reasons.length) return;

  if (input.threadParentId) {
    const { data: parent, error } = await supabase
      .from('messages')
      .select('id')
      .eq('id', input.threadParentId)
      .eq('channel_id', channelId)
      .is('thread_parent_id', null)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    fail(error);
    if (!parent) throw new BadRequestException('Referenced message was not found');
  }
  const { count, error: countError } = await supabase
    .from('held_posts')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('author_profile_id', profile.id)
    .eq('status', 'pending');
  fail(countError);
  if ((count ?? 0) >= MAX_WAITING_POSTS) {
    refuse(
      `You have ${MAX_WAITING_POSTS} posts waiting for a moderator. Post again once they have looked.`,
      'community',
    );
  }

  const { data: held, error } = await supabase
    .from('held_posts')
    .insert({
      ...(input.clientMessageId ? { id: input.clientMessageId } : {}),
      org_id: orgId,
      channel_id: channelId,
      author_profile_id: profile.id,
      thread_parent_id: input.threadParentId ?? null,
      content: input.content,
      mentions: input.mentions,
      reasons,
    })
    .select('id')
    .single<{ id: string }>();
  fail(error);
  const moderators = await listPermissionHolders(supabase, orgId, ['community.moderate']);
  await publishCommunityNotice(supabase, {
    orgId,
    kind: 'held',
    subjectId: held!.id,
    channelId,
    channelTopic: settings.topic,
    recipientIds: moderators.map((holder) => holder.profileId),
  });
  refuse(POST_HELD_MESSAGE, 'held');
}

/**
 * An edit may not do what a post would have been held for, or approval would mean
 * nothing: post something harmless, then change it.
 */
export async function assertCommunityEditAllowed(input: {
  supabase: SupabaseServiceClient;
  orgId: string;
  channelId: string;
  accountId: string;
  content: string;
}): Promise<void> {
  const { data, error } = await input.supabase
    .from('channels')
    .select('purpose')
    .eq('id', input.channelId)
    .maybeSingle<{ purpose: string }>();
  fail(error);
  if (data?.purpose !== 'community') return;
  if (await moderatesCommunity(input.supabase, input.orgId, input.accountId)) return;
  const settings = await settingsOf(input.supabase, input.channelId);
  if (contentHoldReasons(input.content).length) {
    refuse(
      'Links and contact details can’t be added in an edit. Post it again and a moderator will look.',
      'community',
    );
  }
  if (
    settings.approval_posts > 0 &&
    (await postCount(input.supabase, input.orgId, input.accountId)) <=
      settings.approval_posts
  ) {
    refuse(
      'Your first posts can’t be edited, because a moderator approved them. Delete this one and post again.',
      'community',
    );
  }
}

/** Whether either of two accounts has blocked the other. */
export async function isBlockedPair(
  supabase: SupabaseServiceClient,
  orgId: string,
  a: string | null | undefined,
  b: string | null | undefined,
): Promise<boolean> {
  if (!a || !b) return false;
  const { data, error } = await supabase
    .from('member_blocks')
    .select('blocker_account_id')
    .eq('org_id', orgId)
    .in('blocker_account_id', [a, b])
    .in('blocked_account_id', [a, b])
    .limit(1);
  fail(error);
  return Boolean(data?.length);
}
