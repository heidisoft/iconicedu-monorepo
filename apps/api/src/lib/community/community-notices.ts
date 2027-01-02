import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

export type CommunityNoticeKind = 'held' | 'approved' | 'returned' | 'publish_request';

/** Tells people about a waiting post, what became of it, or a request to publish. */
export async function publishCommunityNotice(
  supabase: SupabaseServiceClient,
  input: {
    orgId: string;
    kind: CommunityNoticeKind;
    /** The held post or publication it is about. */
    subjectId: string;
    channelId: string;
    channelTopic: string;
    recipientIds: string[];
    /** What the moderator wrote to the author. */
    response?: string | null;
  },
): Promise<void> {
  await Promise.all(
    [...new Set(input.recipientIds)].map((userId) =>
      publishActivityEvent({
        supabase,
        orgId: input.orgId,
        eventType: 'community.notice',
        sourceKind: 'system',
        scope: { kind: 'user', userId },
        audienceRules: [{ kind: 'users_only', userIds: [userId] }],
        payload: {
          kind: input.kind,
          channelId: input.channelId,
          channelTopic: input.channelTopic,
          ...(input.response ? { response: input.response } : {}),
        },
        dedupeKey: `community.notice:${input.kind}:${input.subjectId}:${userId}`,
      }),
    ),
  );
}

export function communityNoticeCopy(payload: Record<string, unknown>) {
  const topic =
    typeof payload.channelTopic === 'string' ? payload.channelTopic : 'the community';
  switch (payload.kind) {
    case 'approved':
      return {
        title: 'Your post is up',
        summary: `Everyone in ${topic} can see it now.`,
      };
    case 'returned':
      return {
        title: 'Your post was not published',
        summary:
          typeof payload.response === 'string'
            ? payload.response
            : `A moderator of ${topic} sent it back.`,
      };
    case 'publish_request':
      return {
        title: 'May we publish what you wrote?',
        summary: `Your words in ${topic} could help other families. See the page and decide.`,
      };
    default:
      return {
        title: 'A post is waiting for a moderator',
        summary: `Someone posted in ${topic}. Read it on the web and decide.`,
      };
  }
}

/** Where the notice leads, on the web. */
export function communityNoticePath(payload: Record<string, unknown>): string {
  switch (payload.kind) {
    case 'approved':
      return `/c/${String(payload.channelId)}`;
    case 'held':
      return '/admin/community';
    default:
      return '/community';
  }
}
