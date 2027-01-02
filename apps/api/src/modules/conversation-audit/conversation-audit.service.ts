import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import {
  AUDIT_REASON_MAX_LENGTH,
  AUDIT_REASON_MIN_LENGTH,
  AUDIT_SESSION_MINUTES,
  type AuditableConversation,
  type AuditedMessage,
  type ConversationAuditPage,
  type ConversationAuditRequest,
  isReviewableConversation,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { readableByAuditor } from '@iconicedu/api/lib/messages/auditable-messages';
import { addOnEnabled } from '@iconicedu/api/lib/org/add-ons';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { resolveAvatarUrls } from '@iconicedu/api/lib/profile/avatar-urls';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { TYPE_TABLE } from '@iconicedu/api/modules/messages/messages.service';
import { parseAuditCursor } from '@iconicedu/api/modules/audit/audit.service';

const PAGE_SIZE = 50;
const FILES_BUCKET = 'channel-files';
const FILE_URL_SECONDS = 10 * 60;
/** The database returns at most this many rows at once. */
const ROWS_AT_ONCE = 1000;
/** Where each kind of message keeps its words. */
const TEXT_KEYS = ['text', 'content', 'caption', 'title', 'summary', 'description'];

/** The rest of the words on a card, in the order it shows them. */
const DETAIL_KEYS = [
  'title',
  'assignmentTitle',
  'sessionTitle',
  'subject',
  'prompt',
  'description',
  'summary',
  'comment',
  'feedback',
];
const PAYLOAD_TABLE: Record<string, string> = {
  ...TYPE_TABLE,
  'design-file-update': 'message_design_file_update',
  'live-session-started': 'message_live_session_started',
};
const MESSAGE_COLUMNS =
  'id, sender_profile_id, type, created_at, thread_parent_id, visibility_type, visibility_user_id, visibility_user_ids, is_hidden, deleted_at, deleted_by, content_purged_at';

type ChannelRow = {
  id: string;
  kind: AuditableConversation['kind'];
  topic: string | null;
  purpose: string | null;
  status: string;
};
type PersonRow = {
  id: string;
  kind: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_source: string | null;
  avatar_url: string | null;
  ui_theme_key: string | null;
};
type Person = AuditedMessage['sender'];
type Reader = { authUserId: string; accountId: string };
type MessageRow = {
  id: string;
  sender_profile_id: string;
  type: string;
  created_at: string;
  thread_parent_id: string | null;
  visibility_type: string | null;
  visibility_user_id: string | null;
  visibility_user_ids: string[] | null;
  is_hidden: boolean | null;
  deleted_at: string | null;
  deleted_by: string | null;
  content_purged_at: string | null;
};
type Payload = Record<string, unknown>;

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

export function auditText(payload: Payload | null | undefined): string | null {
  for (const key of TEXT_KEYS) {
    const value = payload?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** What a card says besides `auditText`, so nothing someone wrote is missed. */
export function auditDetails(type: string, payload: Payload | null | undefined) {
  if (!payload || type === 'text') return [];
  const keys = type === 'link-preview' ? [...DETAIL_KEYS, 'url'] : DETAIL_KEYS;
  const text = auditText(payload);
  const found = keys.flatMap((key) => {
    const value = payload[key];
    return typeof value === 'string' && value.trim() && value !== text ? [value] : [];
  });
  return [...new Set(found)];
}

function quoted(payload: Payload | undefined): AuditedMessage['replyTo'] {
  const quote = payload?.replyTo as Payload | null | undefined;
  if (typeof quote?.snippet !== 'string' || !quote.snippet) return null;
  const { senderName, snippet } = quote;
  return { senderName: typeof senderName === 'string' ? senderName : 'Someone', snippet };
}

/** The people a message was limited to, besides its sender; null when it wasn't. */
function audienceIds(row: MessageRow): string[] | null {
  switch (row.visibility_type) {
    case 'sender-only':
      return [];
    case 'recipient-only':
      return row.visibility_user_id ? [row.visibility_user_id] : [];
    case 'specific-users':
      return (row.visibility_user_ids ?? []).filter((id) => id !== row.sender_profile_id);
    default:
      return null;
  }
}

export function parseAuditReason(value: unknown): string {
  const reason = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (
    reason.length < AUDIT_REASON_MIN_LENGTH ||
    reason.length > AUDIT_REASON_MAX_LENGTH
  ) {
    throw new BadRequestException(
      `Say why you are reading this conversation, in ${AUDIT_REASON_MIN_LENGTH} to ${AUDIT_REASON_MAX_LENGTH} characters`,
    );
  }
  return reason;
}

/**
 * Reading any conversation for safeguarding (ADR-028 §5), and the only way to read a direct
 * or group message without being in it: direct database reads were removed for those, so none
 * can happen without a record. It writes to the audit log and nowhere else: no read state, no
 * presence, no thread participant.
 */
@Injectable()
export class ConversationAuditService {
  /** Whose conversation it is, so an auditor can check before giving a reason. */
  async conversation(
    authUserId: string,
    orgId: string,
    channelId: string,
  ): Promise<AuditableConversation> {
    await requireOrgPermission(authUserId, orgId, 'messages.audit');
    return this.requireConversation(createSupabaseServiceClient(), orgId, channelId);
  }

  /**
   * A page of a conversation, or of one thread in it, with edits and deletions, after
   * recording who and why.
   */
  async read(
    authUserId: string,
    orgId: string,
    channelId: string,
    request: ConversationAuditRequest,
  ): Promise<ConversationAuditPage> {
    const { accountId } = await requireOrgPermission(authUserId, orgId, 'messages.audit');
    const reason = parseAuditReason(request?.reason);
    const parsed = request.before ? parseAuditCursor(request.before) : null;
    const cursor = parsed ? { createdAt: parsed.occurredAt, id: parsed.id } : null;
    const threadParentId = request.threadParentId ?? null;
    if (threadParentId !== null && !isUUID(threadParentId))
      throw new BadRequestException('threadParentId must be an id');
    const supabase = createSupabaseServiceClient();
    const conversation = await this.requireConversation(supabase, orgId, channelId);

    // Before anything is read: an audit that can't be recorded doesn't happen.
    await this.record(supabase, {
      orgId,
      accountId,
      reason,
      conversation,
    });

    let query = supabase
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('org_id', orgId)
      .eq('channel_id', channelId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE + 1);
    query = threadParentId
      ? query.eq('thread_parent_id', threadParentId)
      : query.is('thread_parent_id', null);
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const found = rowsOf(await query.returns<MessageRow[]>());
    const page = found.slice(0, PAGE_SIZE);
    const oldest = page.at(-1);
    const reader = { authUserId, accountId };
    const readable = await this.readable(supabase, orgId, reader, conversation, page);
    return {
      conversation,
      messages: await this.hydrate(
        supabase,
        orgId,
        reader,
        conversation,
        readable.reverse(),
      ),
      nextCursor:
        found.length > PAGE_SIZE && oldest ? `${oldest.created_at}|${oldest.id}` : null,
    };
  }

  /** A page can come back short: what is left out is never counted for the reader. */
  private async readable<T extends { id: string }>(
    supabase: SupabaseServiceClient,
    orgId: string,
    reader: Reader,
    conversation: AuditableConversation,
    rows: T[],
  ): Promise<T[]> {
    if (!conversation.isSupport) return [...rows];
    const ids = await readableByAuditor(
      supabase,
      orgId,
      reader.authUserId,
      rows.map((row) => row.id),
    );
    return rows.filter((row) => ids.has(row.id));
  }

  /** How many replies each of these has, and when the last one was. */
  private async replies(
    supabase: SupabaseServiceClient,
    orgId: string,
    reader: Reader,
    conversation: AuditableConversation,
    parentIds: string[],
  ) {
    const found: Array<{ id: string; thread_parent_id: string; created_at: string }> = [];
    if (!parentIds.length) return new Map<string, { count: number; lastAt: string }>();
    for (let from = 0; ; from += ROWS_AT_ONCE) {
      const rows = rowsOf(
        await supabase
          .from('messages')
          .select('id, thread_parent_id, created_at')
          .eq('org_id', orgId)
          .in('thread_parent_id', parentIds)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + ROWS_AT_ONCE - 1)
          .returns<typeof found>(),
      );
      found.push(...rows);
      if (rows.length < ROWS_AT_ONCE) break;
    }
    const byParent = new Map<string, { count: number; lastAt: string }>();
    for (const row of await this.readable(supabase, orgId, reader, conversation, found))
      byParent.set(row.thread_parent_id, {
        count: (byParent.get(row.thread_parent_id)?.count ?? 0) + 1,
        lastAt: row.created_at,
      });
    return byParent;
  }

  private async requireConversation(
    supabase: SupabaseServiceClient,
    orgId: string,
    channelId: string,
  ): Promise<AuditableConversation> {
    const { data: channel, error } = await supabase
      .from('channels')
      .select('id, kind, topic, purpose, status')
      .eq('org_id', orgId)
      .eq('id', channelId)
      .is('deleted_at', null)
      .maybeSingle<ChannelRow>();
    if (error) throw new InternalServerErrorException(error.message);
    // ADR-040 §8: a community is hidden while the add-on is off.
    if (
      !channel ||
      (channel.purpose === 'community' &&
        !(await addOnEnabled(orgId, 'community_channels', supabase)))
    )
      throw new NotFoundException('Conversation not found');
    return this.describe(supabase, orgId, channel);
  }

  /** Once per auditor and conversation in a sitting, however many pages they read. */
  private async record(
    supabase: SupabaseServiceClient,
    input: {
      orgId: string;
      accountId: string;
      reason: string;
      conversation: AuditableConversation;
    },
  ) {
    const since = new Date(Date.now() - AUDIT_SESSION_MINUTES * 60_000).toISOString();
    const { data, error } = await supabase
      .from('audit_events')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('actor_account_id', input.accountId)
      .eq('action', 'conversation.audited')
      .eq('target_id', input.conversation.channelId)
      .gte('occurred_at', since)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException('Could not record the audit');
    if (data) return;
    await recordOrgAuditEvent(supabase, {
      orgId: input.orgId,
      actorAccountId: input.accountId,
      action: 'conversation.audited',
      targetType: 'channel',
      targetId: input.conversation.channelId,
      details: {
        reason: input.reason,
        kind: input.conversation.kind,
        ...(input.conversation.title === null
          ? {
              participants: input.conversation.participants.map(
                (person) => person.displayName,
              ),
            }
          : { title: input.conversation.title }),
      },
    });
  }

  private async describe(
    supabase: SupabaseServiceClient,
    orgId: string,
    channel: ChannelRow,
  ): Promise<AuditableConversation> {
    const isDirect = isReviewableConversation(channel.kind);
    const isSupport = channel.purpose === 'support';
    const [members, latest] = await Promise.all([
      supabase
        .from('channel_members')
        .select('profile_id', { count: 'exact' })
        .eq('org_id', orgId)
        .eq('channel_id', channel.id)
        .is('deleted_at', null)
        // Only the people in a direct or group message are named, and those are few.
        .limit(isDirect ? ROWS_AT_ONCE : 1)
        .returns<Array<{ profile_id: string }>>(),
      supabase
        .from('messages')
        .select('created_at')
        .eq('org_id', orgId)
        .eq('channel_id', channel.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .returns<Array<{ created_at: string }>>(),
    ]);
    const ids = isDirect ? rowsOf(members).map((member) => member.profile_id) : [];
    const people = await this.people(supabase, orgId, ids);
    return {
      channelId: channel.id,
      kind: channel.kind,
      title: isDirect ? null : channel.topic?.trim() || 'Untitled channel',
      status: channel.status === 'archived' ? 'archived' : 'active',
      participants: ids.flatMap((id) => people.get(id) ?? []),
      memberCount: members.count ?? rowsOf(members).length,
      isSupport,
      // It could be a question left out of the audit.
      lastMessageAt: isSupport ? null : (rowsOf(latest)[0]?.created_at ?? null),
    };
  }

  private async people(
    supabase: SupabaseServiceClient,
    orgId: string,
    ids: string[],
  ): Promise<Map<string, Person>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = rowsOf(
      await supabase
        .from('profiles')
        .select(
          'id, kind, display_name, first_name, last_name, avatar_source, avatar_url, ui_theme_key',
        )
        .eq('org_id', orgId)
        .in('id', unique)
        .returns<PersonRow[]>(),
    );
    const avatars = await resolveAvatarUrls(supabase, rows);
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          kind: row.kind,
          displayName: participantDisplayName(row),
          avatarUrl: avatars.get(row.id) ?? null,
          themeKey: row.ui_theme_key,
        },
      ]),
    );
  }

  private async hydrate(
    supabase: SupabaseServiceClient,
    orgId: string,
    reader: Reader,
    conversation: AuditableConversation,
    rows: MessageRow[],
  ): Promise<AuditedMessage[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const payloads = new Map<string, Payload>();
    type FileRow = { message_id: string; name: string | null; url: string };
    const [people, revisions, files, media, reactions, flagged, replies] =
      await Promise.all([
        this.people(
          supabase,
          orgId,
          rows.flatMap((row) => [
            row.sender_profile_id,
            ...(row.deleted_by ? [row.deleted_by] : []),
            ...(conversation.isSupport ? [] : (audienceIds(row) ?? [])),
          ]),
        ),
        supabase
          .from('message_revisions')
          .select('message_id, payload, created_at')
          .in('message_id', ids)
          .order('created_at', { ascending: true })
          .returns<Array<{ message_id: string; payload: Payload; created_at: string }>>()
          .then(rowsOf),
        supabase
          .from('channel_files')
          .select('message_id, name, url, mime_type')
          .in('message_id', ids)
          .returns<Array<FileRow & { mime_type: string | null }>>()
          .then(rowsOf),
        supabase
          .from('channel_media')
          .select('message_id, name, url')
          .in('message_id', ids)
          .returns<FileRow[]>()
          .then(rowsOf),
        supabase
          .from('message_reactions')
          .select('message_id, emoji')
          .in('message_id', ids)
          .is('deleted_at', null)
          .returns<Array<{ message_id: string; emoji: string }>>()
          .then(rowsOf),
        // Only the reader's own: another report may be confidential.
        supabase
          .from('message_reports')
          .select('message_id, reporter:profiles!reporter_profile_id!inner(account_id)')
          .in('message_id', ids)
          .eq('status', 'open')
          .eq('reporter.account_id', reader.accountId)
          .returns<Array<{ message_id: string }>>()
          .then((result) => new Set(rowsOf(result).map((row) => row.message_id))),
        this.replies(
          supabase,
          orgId,
          reader,
          conversation,
          rows.filter((row) => !row.thread_parent_id).map((row) => row.id),
        ),
        ...[...new Set(rows.map((row) => row.type))].map(async (type) => {
          const table = PAYLOAD_TABLE[type];
          if (!table) return;
          const found = rowsOf(
            await supabase
              .from(table)
              .select('message_id, payload')
              .in(
                'message_id',
                rows.filter((row) => row.type === type).map((row) => row.id),
              )
              .returns<Array<{ message_id: string; payload: Payload }>>(),
          );
          found.forEach((row) => payloads.set(row.message_id, row.payload));
        }),
      ]);

    const attachments: Array<{
      messageId: string;
      name: string;
      path: string;
      kind: AuditedMessage['attachments'][number]['kind'];
    }> = [
      ...files.map((file) => ({
        messageId: file.message_id,
        name: file.name || 'File',
        path: file.url,
        kind: /^image\//.test(file.mime_type ?? '')
          ? ('image' as const)
          : /^audio\//.test(file.mime_type ?? '')
            ? ('audio' as const)
            : ('file' as const),
      })),
      ...media.map((file) => ({
        messageId: file.message_id,
        name: file.name || 'Picture',
        path: file.url,
        kind: 'image' as const,
      })),
    ];
    for (const row of rows) {
      const payload = payloads.get(row.id);
      if (row.type !== 'audio-recording' || !payload) continue;
      const path = payload.storagePath ?? payload.url;
      if (typeof path === 'string')
        attachments.push({
          messageId: row.id,
          name: 'Voice message',
          path,
          kind: 'audio',
        });
    }
    const urls = await this.signedUrls(
      supabase,
      attachments.map((file) => file.path),
    );

    return rows.map((row) => {
      const counts = new Map<string, number>();
      for (const reaction of reactions) {
        if (reaction.message_id === row.id)
          counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
      }
      return {
        id: row.id,
        threadParentId: row.thread_parent_id,
        replyCount: replies.get(row.id)?.count ?? 0,
        lastReplyAt: replies.get(row.id)?.lastAt ?? null,
        sender: people.get(row.sender_profile_id) ?? {
          id: row.sender_profile_id,
          displayName: 'Someone',
          kind: 'unknown',
          avatarUrl: null,
          themeKey: null,
        },
        type: row.type,
        createdAt: row.created_at,
        text: auditText(payloads.get(row.id)),
        details: auditDetails(row.type, payloads.get(row.id)),
        replyTo: quoted(payloads.get(row.id)),
        visibleTo:
          // Who reads support follows the question, not the staff listed when it was sent.
          conversation.isSupport
            ? null
            : (audienceIds(row)?.map((id) => people.get(id)?.displayName ?? 'Someone') ??
              null),
        attachments: attachments
          .filter((file) => file.messageId === row.id)
          .map((file) => ({
            name: file.name,
            url: urls.get(file.path) ?? null,
            kind: file.kind,
          })),
        reactions: [...counts].map(([emoji, count]) => ({ emoji, count })),
        earlierVersions: revisions
          .filter((revision) => revision.message_id === row.id)
          .map((revision) => ({
            text: auditText(revision.payload) ?? '',
            replacedAt: revision.created_at,
          })),
        isHidden: Boolean(row.is_hidden),
        deletedAt: row.deleted_at,
        deletedByName: row.deleted_by
          ? (people.get(row.deleted_by)?.displayName ?? null)
          : null,
        isErased: Boolean(row.content_purged_at),
        isFlaggedByMe: flagged.has(row.id),
      };
    });
  }

  /** Links that work for a few minutes, so a copied one soon stops working. */
  private async signedUrls(supabase: SupabaseServiceClient, paths: string[]) {
    const urls = new Map<string, string | null>();
    const toSign = [...new Set(paths)].filter((path) => {
      if (!/^https?:\/\//i.test(path)) return true;
      urls.set(path, path);
      return false;
    });
    if (!toSign.length) return urls;
    const { data } = await supabase.storage
      .from(FILES_BUCKET)
      .createSignedUrls(toSign, FILE_URL_SECONDS);
    for (const item of data ?? []) if (item.path) urls.set(item.path, item.signedUrl);
    return urls;
  }
}
