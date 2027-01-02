import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MessageVM,
  MessageRow,
  MessageRowsVM,
  UserProfileVM,
  ThreadVM,
  ReactionVM,
} from '@iconicedu/shared-types';

import { getMessageRows } from '@iconicedu/web/lib/api/message-rows';
import { buildUserProfileById } from '@iconicedu/web/lib/profile/builders/user-profile.builder';
import { mapMessageRowToVM } from '@iconicedu/web/lib/messages/mappers/message.mapper';
import { buildThreadById } from '@iconicedu/web/lib/messages/builders/thread.builder';
import { listSessionCompletions } from '@iconicedu/web/lib/api/session-completions';

type MessageBuildOptions = {
  threadsById?: Map<string, ThreadVM>;
  limit?: number;
  beforeCreatedAt?: string | null;
  accountId?: string;
  profileId?: string;
};

export async function buildMessagesByChannelId(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  options: MessageBuildOptions = {},
): Promise<MessageVM[]> {
  const paged = Boolean(options.limit || options.beforeCreatedAt);
  const related = await getMessageRows(supabase, orgId, {
    channelId,
    limit: paged ? (options.limit ?? 50) : undefined,
    before: paged ? (options.beforeCreatedAt ?? undefined) : undefined,
    profileId: options.profileId,
  });
  if (!related.messages.length) {
    return [];
  }
  return mapRowsToMessages(supabase, orgId, related, options);
}

export async function buildMessagesPageByChannelId(
  supabase: SupabaseClient,
  orgId: string,
  channelId: string,
  options: {
    limit: number;
    beforeCreatedAt?: string | null;
    threadsById?: Map<string, ThreadVM>;
    profileId?: string;
  },
): Promise<{
  messages: MessageVM[];
  hasMore: boolean;
  nextCursor: string | null;
}> {
  const related = await getMessageRows(supabase, orgId, {
    channelId,
    limit: options.limit,
    before: options.beforeCreatedAt ?? undefined,
    profileId: options.profileId,
  });
  if (!related.messages.length) {
    return {
      messages: [],
      hasMore: false,
      nextCursor: null,
    };
  }

  return {
    messages: await mapRowsToMessages(supabase, orgId, related, options),
    hasMore: related.hasMore,
    nextCursor: related.nextCursor,
  };
}

export async function buildMessageById(
  supabase: SupabaseClient,
  orgId: string,
  messageId: string,
  options: MessageBuildOptions = {},
): Promise<MessageVM | null> {
  const related = await getMessageRows(supabase, orgId, {
    messageIds: [messageId],
    profileId: options.profileId,
  });
  const row = related.messages[0] ?? null;
  if (!row) {
    return null;
  }

  const [sender, thread] = await Promise.all([
    buildUserProfileById(supabase, row.sender_profile_id),
    row.thread_id
      ? buildThreadById(supabase, orgId, row.thread_id, {
          accountId: options.accountId,
        })
      : Promise.resolve(null),
  ]);

  if (!sender) {
    return null;
  }

  return mapMessageRowToVM(
    {
      ...row,
      is_saved: related.savedMessageIds.includes(row.id),
    },
    {
      sender,
      payload: payloadsByMessageId(related).get(row.id) ?? null,
      reactions:
        reactionsByMessageId(related, { accountId: options.accountId }).get(row.id) ?? [],
      thread:
        thread ?? (row.thread_id ? options.threadsById?.get(row.thread_id) : undefined),
    },
  );
}

export async function buildMessagesByThreadId(
  supabase: SupabaseClient,
  orgId: string,
  threadId: string,
  options: {
    accountId?: string;
    profileId?: string;
    parentMessageId?: string | null;
  } = {},
): Promise<MessageVM[]> {
  // The thread's messages, and with a parent message that message and its replies,
  // oldest first.
  const related = await getMessageRows(supabase, orgId, {
    threadId,
    parentMessageId: options.parentMessageId,
    profileId: options.profileId,
  });
  const rows = related.messages;

  if (!rows.length) return [];

  const thread = await buildThreadById(supabase, orgId, threadId, {
    accountId: options.accountId,
  });
  const threadsById = thread ? new Map([[threadId, thread]]) : undefined;

  const mapped = await mapRowsToMessages(supabase, orgId, related, {
    threadsById,
    accountId: options.accountId,
    profileId: options.profileId,
  });
  if (!thread || !options.parentMessageId) {
    return mapped;
  }

  const rowById = new Map(rows.map((row) => [row.id, row]));
  return mapped.map((message) => {
    const sourceRow = rowById.get(message.ids.id);
    if (!sourceRow) return message;
    if (message.social.thread) return message;
    if (sourceRow.thread_parent_id !== options.parentMessageId) return message;
    return {
      ...message,
      social: {
        ...message.social,
        thread,
      },
    };
  });
}

/** Each message's payload, with storage paths added to files, images and recordings. */
function payloadsByMessageId(
  related: MessageRowsVM,
): Map<string, Record<string, unknown>> {
  const payloadMap = new Map<string, Record<string, unknown>>(
    related.payloads.map((row) => [row.message_id, row.payload]),
  );
  const rows = related.messages;
  rows
    .filter(
      (row) =>
        row.type === 'file' || row.type === 'image' || row.type === 'audio-recording',
    )
    .forEach((row) => {
      const payload = payloadMap.get(row.id);
      if (!payload || typeof payload.url !== 'string') {
        return;
      }

      const normalizedAttachments = Array.isArray(payload.attachments)
        ? payload.attachments.map((attachment) => {
            if (
              !attachment ||
              typeof attachment !== 'object' ||
              typeof attachment.url !== 'string'
            ) {
              return attachment;
            }

            return {
              ...attachment,
              storagePath:
                typeof attachment.storagePath === 'string'
                  ? attachment.storagePath
                  : attachment.url,
            };
          })
        : undefined;

      payloadMap.set(row.id, {
        ...payload,
        storagePath:
          typeof payload.storagePath === 'string' ? payload.storagePath : payload.url,
        ...(normalizedAttachments ? { attachments: normalizedAttachments } : {}),
      });
    });

  return payloadMap;
}

function reactionsByMessageId(
  related: MessageRowsVM,
  options: Pick<MessageBuildOptions, 'accountId'> = {},
): Map<string, ReactionVM[]> {
  const countRows = related.reactionCounts;
  const reactionRows = related.reactions;
  const profileIdByAccountId = new Map(
    related.reactionProfiles.map((profile) => [profile.account_id, profile.id]),
  );
  const groupedCounts = groupBy(countRows, (row) => row.message_id);
  const groupedReactions = groupBy(reactionRows, (row) => row.message_id);
  const result = new Map<string, ReactionVM[]>();
  groupedCounts.forEach((items, messageId) => {
    const reactionsForMessage = groupedReactions.get(messageId) ?? [];
    result.set(
      messageId,
      items
        .map((item) => {
          const reactionsForEmoji = reactionsForMessage
            .filter((reaction) => reaction.emoji === item.emoji)
            .sort((left, right) => left.account_id.localeCompare(right.account_id));

          return {
            emoji: item.emoji,
            count: item.count,
            reactedByMe: options.accountId
              ? reactionsForEmoji.some(
                  (reaction) => reaction.account_id === options.accountId,
                )
              : undefined,
            sampleUserIds: reactionsForEmoji
              .slice(0, 3)
              .map((reaction) => profileIdByAccountId.get(reaction.account_id))
              .filter((profileId): profileId is string => Boolean(profileId)),
          } satisfies ReactionVM;
        })
        .sort((left, right) => left.emoji.localeCompare(right.emoji)),
    );
  });
  return result;
}

async function resolveProfilesById(
  supabase: SupabaseClient,
  profileIds: string[],
): Promise<Map<string, UserProfileVM>> {
  const profiles = await Promise.all(
    profileIds.map((profileId) => buildUserProfileById(supabase, profileId)),
  );
  const map = new Map<string, UserProfileVM>();
  profiles.forEach((profile) => {
    if (profile) {
      map.set(profile.ids.id, profile);
    }
  });
  return map;
}

async function mapRowsToMessages(
  supabase: SupabaseClient,
  orgId: string,
  related: MessageRowsVM,
  options: Pick<MessageBuildOptions, 'threadsById' | 'profileId' | 'accountId'> = {},
) {
  const rows = related.messages;
  const messageIds = rows.map((row) => row.id);
  const payloadsById = payloadsByMessageId(related);
  const reactionsById = reactionsByMessageId(related, { accountId: options.accountId });
  const savedMessageIds = new Set(related.savedMessageIds);
  const profilesById = await resolveProfilesById(
    supabase,
    Array.from(new Set(rows.map((row) => row.sender_profile_id))),
  );
  await applySessionFeedbackResponsesToPayloads(
    supabase,
    orgId,
    options.profileId,
    messageIds,
    payloadsById,
  );

  return rows
    .map((row) => {
      const sender = profilesById.get(row.sender_profile_id);
      if (!sender) {
        return null;
      }
      return mapMessageRowToVM(
        {
          ...row,
          is_saved: savedMessageIds.has(row.id),
        },
        {
          sender,
          payload: payloadsById.get(row.id) ?? null,
          reactions: reactionsById.get(row.id) ?? [],
          thread: row.thread_id ? options.threadsById?.get(row.thread_id) : undefined,
        },
      );
    })
    .filter((message): message is MessageVM => Boolean(message));
}

async function applySessionFeedbackResponsesToPayloads(
  supabase: SupabaseClient,
  orgId: string,
  profileId: string | undefined,
  messageIds: string[],
  payloadsById: Map<string, Record<string, unknown>>,
) {
  if (!profileId || !messageIds.length) {
    return;
  }

  const response = await listSessionCompletions(supabase, {
    orgId,
    profileId,
    limit: 50,
  });
  const normalizeIso = (value: string) => {
    const timestamp = new Date(value).getTime();
    return Number.isNaN(timestamp) ? null : new Date(timestamp).toISOString();
  };
  const byOccurrence = new Map(
    response.items.flatMap((completion) => {
      const occurrenceKey = normalizeIso(completion.occurrenceKey);
      return occurrenceKey
        ? ([[`${completion.scheduleId}:${occurrenceKey}`, completion]] as const)
        : [];
    }),
  );
  const bySchedule = new Map(
    response.items.map((completion) => [completion.scheduleId, completion]),
  );

  messageIds.forEach((messageId) => {
    const existing = payloadsById.get(messageId);
    if (!existing || typeof existing.scheduleId !== 'string') return;
    const occurrenceStart =
      typeof existing.occurrenceStart === 'string'
        ? normalizeIso(existing.occurrenceStart)
        : null;
    const completion =
      (occurrenceStart
        ? byOccurrence.get(`${existing.scheduleId}:${occurrenceStart}`)
        : null) ?? bySchedule.get(existing.scheduleId);
    if (!completion) return;

    payloadsById.set(messageId, {
      ...existing,
      sessionCompletionId: completion.id,
      submittedAt: completion.ratedAt ?? null,
      rating: completion.rating ?? null,
      comment: completion.ratingComment ?? null,
    });
  });
}

function groupBy<T, K extends string>(rows: T[], getKey: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  rows.forEach((row) => {
    const key = getKey(row);
    const bucket = map.get(key) ?? [];
    bucket.push(row);
    map.set(key, bucket);
  });
  return map;
}
