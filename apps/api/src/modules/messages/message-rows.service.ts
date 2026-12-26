import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type {
  MessageReactionCountRow,
  MessageReactionRow,
  MessageRow,
  MessageRowsVM,
  ThreadParticipantRow,
  ThreadRow,
  ThreadRowsVM,
} from '@iconicedu/shared-types';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

type Db = ReturnType<typeof createSupabaseSessionClient>;

const MESSAGE_COLUMNS =
  'id, org_id, channel_id, sender_profile_id, type, created_at, visibility_type, visibility_user_id, visibility_user_ids, is_edited, edited_at, is_saved, is_hidden, thread_id, thread_parent_id, created_by, updated_at, updated_by, deleted_at, deleted_by';
const AUDIT_COLUMNS =
  'created_at, created_by, updated_at, updated_by, deleted_at, deleted_by';
const THREAD_COLUMNS = `id, org_id, channel_id, parent_message_id, snippet, author_id, author_name, message_count, last_reply_at, ${AUDIT_COLUMNS}`;
const THREAD_PARTICIPANT_COLUMNS = `id, org_id, thread_id, profile_id, ${AUDIT_COLUMNS}`;
const REACTION_COLUMNS = `id, org_id, message_id, emoji, account_id, ${AUDIT_COLUMNS}`;
const REACTION_COUNT_COLUMNS = `id, org_id, message_id, emoji, count, ${AUDIT_COLUMNS}`;

/** The table that holds each kind of message's payload. */
const PAYLOAD_TABLES: Record<string, string> = {
  text: 'message_text',
  image: 'message_image',
  file: 'message_file',
  'design-file-update': 'message_design_file_update',
  'payment-reminder': 'message_payment_reminder',
  'event-reminder': 'message_event_reminder',
  'feedback-request': 'message_feedback_request',
  'lesson-assignment': 'message_lesson_assignment',
  'progress-update': 'message_progress_update',
  'session-booking': 'message_session_booking',
  'session-complete': 'message_session_complete',
  'session-summary': 'message_session_summary',
  'homework-submission': 'message_homework_submission',
  'link-preview': 'message_link_preview',
  'audio-recording': 'message_audio_recording',
  'live-session-started': 'message_live_session_started',
};

export type MessageRowsInput = {
  orgId: string;
  /** A channel's messages: all of them, or a page of `limit` older than `before`. */
  channelId?: string;
  limit?: number;
  before?: string;
  /** These messages. */
  messageIds?: string[];
  /** A thread's messages, and with `parentMessageId` that message and its replies too. */
  threadId?: string;
  parentMessageId?: string;
  /** Whose saves to report. */
  profileId?: string;
};

function rows<T>(result: { data: T[] | null; error: { message: string } | null }) {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

function messages(db: Db, orgId: string) {
  return db
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('org_id', orgId)
    .is('deleted_at', null);
}

const byCreatedAt = (a: MessageRow, b: MessageRow) =>
  new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

/**
 * Message and thread rows for web's message builders (ADR-038 phase 5f). Every read uses
 * the person's session, as web's did, so row-level security decides what they see.
 */
@Injectable()
export class MessageRowsService {
  async list(accessToken: string, input: MessageRowsInput): Promise<MessageRowsVM> {
    const db = createSupabaseSessionClient(accessToken);
    const { messages: found, hasMore, nextCursor } = await this.messages(db, input);
    const ids = found.map((row) => row.id);
    if (!ids.length) {
      return {
        messages: [],
        hasMore: false,
        nextCursor: null,
        payloads: [],
        reactionCounts: [],
        reactions: [],
        reactionProfiles: [],
        savedMessageIds: [],
      };
    }

    const idsByTable = new Map<string, string[]>();
    found.forEach((row) => {
      const table = PAYLOAD_TABLES[row.type];
      if (!table) return;
      idsByTable.set(table, [...(idsByTable.get(table) ?? []), row.id]);
    });
    const [payloads, reactionCounts, reactions, saves] = await Promise.all([
      Promise.all(
        Array.from(idsByTable, async ([table, tableIds]) =>
          rows<{ message_id: string; payload: Record<string, unknown> }>(
            await db
              .from(table)
              .select('message_id, payload')
              .eq('org_id', input.orgId)
              .in('message_id', tableIds)
              .is('deleted_at', null),
          ),
        ),
      ),
      db
        .from('message_reaction_counts')
        .select(REACTION_COUNT_COLUMNS)
        .eq('org_id', input.orgId)
        .in('message_id', ids)
        .is('deleted_at', null)
        .returns<MessageReactionCountRow[]>(),
      db
        .from('message_reactions')
        .select(REACTION_COLUMNS)
        .eq('org_id', input.orgId)
        .in('message_id', ids)
        .is('deleted_at', null)
        .returns<MessageReactionRow[]>(),
      input.profileId
        ? db
            .from('message_saves')
            .select('message_id')
            .eq('org_id', input.orgId)
            .eq('profile_id', input.profileId)
            .in('message_id', ids)
            .is('deleted_at', null)
            .returns<{ message_id: string }[]>()
        : Promise.resolve({ data: [], error: null }),
    ]);
    const reactionRows = rows(reactions);
    const accountIds = Array.from(new Set(reactionRows.map((row) => row.account_id)));
    const reactionProfiles = accountIds.length
      ? rows(
          await db
            .from('profiles')
            .select('id, account_id')
            .eq('org_id', input.orgId)
            .in('account_id', accountIds)
            .is('deleted_at', null)
            .returns<{ id: string; account_id: string }[]>(),
        )
      : [];

    return {
      messages: found,
      hasMore,
      nextCursor,
      payloads: payloads.flat(),
      reactionCounts: rows(reactionCounts),
      reactions: reactionRows,
      reactionProfiles,
      savedMessageIds: rows<{ message_id: string }>(saves).map((row) => row.message_id),
    };
  }

  async threads(
    accessToken: string,
    input: { orgId: string; channelId?: string; threadId?: string },
  ): Promise<ThreadRowsVM> {
    const db = createSupabaseSessionClient(accessToken);
    let query = db
      .from('threads')
      .select(THREAD_COLUMNS)
      .eq('org_id', input.orgId)
      .is('deleted_at', null);
    if (input.channelId) query = query.eq('channel_id', input.channelId);
    if (input.threadId) query = query.eq('id', input.threadId);
    const threads = rows(await query.returns<ThreadRow[]>());
    if (!threads.length) return { threads: [], participants: [] };
    const participants = rows(
      await db
        .from('thread_participants')
        .select(THREAD_PARTICIPANT_COLUMNS)
        .eq('org_id', input.orgId)
        .in(
          'thread_id',
          threads.map((thread) => thread.id),
        )
        .is('deleted_at', null)
        .returns<ThreadParticipantRow[]>(),
    );
    return { threads, participants };
  }

  /** The messages asked for, oldest first. */
  private async messages(
    db: Db,
    input: MessageRowsInput,
  ): Promise<{ messages: MessageRow[]; hasMore: boolean; nextCursor: string | null }> {
    if (input.messageIds) {
      if (!input.messageIds.length)
        return { messages: [], hasMore: false, nextCursor: null };
      const found = rows(
        await messages(db, input.orgId)
          .in('id', input.messageIds)
          .order('created_at', { ascending: true })
          .returns<MessageRow[]>(),
      );
      return { messages: found, hasMore: false, nextCursor: null };
    }

    if (input.threadId) {
      const [replies, parent] = await Promise.all([
        messages(db, input.orgId)
          .eq('thread_id', input.threadId)
          .order('created_at', { ascending: true })
          .returns<MessageRow[]>(),
        input.parentMessageId
          ? messages(db, input.orgId)
              .or(
                `id.eq.${input.parentMessageId},thread_parent_id.eq.${input.parentMessageId}`,
              )
              .returns<MessageRow[]>()
          : Promise.resolve({ data: [] as MessageRow[], error: null }),
      ]);
      const byId = new Map<string, MessageRow>();
      [...rows(parent), ...rows(replies)].forEach((row) => byId.set(row.id, row));
      return {
        messages: Array.from(byId.values()).sort(byCreatedAt),
        hasMore: false,
        nextCursor: null,
      };
    }

    if (!input.channelId) return { messages: [], hasMore: false, nextCursor: null };
    if (!input.limit) {
      const found = rows(
        await messages(db, input.orgId)
          .eq('channel_id', input.channelId)
          .order('created_at', { ascending: true })
          .returns<MessageRow[]>(),
      );
      return { messages: found, hasMore: false, nextCursor: null };
    }

    const pageSize = Math.max(1, input.limit);
    let query = messages(db, input.orgId)
      .eq('channel_id', input.channelId)
      .order('created_at', { ascending: false })
      .limit(pageSize + 1);
    if (input.before) query = query.lt('created_at', input.before);
    const found = rows(await query.returns<MessageRow[]>());
    const hasMore = found.length > pageSize;
    const page = (hasMore ? found.slice(0, pageSize) : found).reverse();
    return { messages: page, hasMore, nextCursor: page[0]?.created_at ?? null };
  }
}
