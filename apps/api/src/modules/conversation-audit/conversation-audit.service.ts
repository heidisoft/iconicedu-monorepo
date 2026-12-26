import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  AUDIT_REASON_MAX_LENGTH,
  AUDIT_REASON_MIN_LENGTH,
  AUDIT_SESSION_MINUTES,
  type AuditableConversation,
  type AuditableConversationsResponse,
  type AuditedMessage,
  type ConversationAuditPage,
  type ConversationAuditRequest,
  REVIEWABLE_CONVERSATION_KINDS,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import {
  participantDisplayName,
  toSearchTerm,
} from '@iconicedu/api/modules/channels/admin-channels.service';
import { TYPE_TABLE } from '@iconicedu/api/modules/messages/messages.service';
import { parseAuditCursor } from '@iconicedu/api/modules/audit/audit.service';

const PAGE_SIZE = 50;
const MAX_CONVERSATIONS = 50;
const MAX_PEOPLE = 50;
const MAX_MEMBERSHIPS = 500;
const FILES_BUCKET = 'channel-files';
const FILE_URL_SECONDS = 10 * 60;
const DIRECT_KINDS: string[] = [...REVIEWABLE_CONVERSATION_KINDS];
/** Where each kind of message keeps its words. */
const TEXT_KEYS = ['text', 'content', 'caption', 'title', 'summary', 'description'];

type ChannelRow = { id: string; kind: 'dm' | 'group_dm'; status: string };
type PersonRow = {
  id: string;
  kind: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};
type MessageRow = {
  id: string;
  sender_profile_id: string;
  type: string;
  created_at: string;
  thread_parent_id: string | null;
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
 * The only way to read a direct or group message without being in it (ADR-028 §5). Direct
 * database reads were removed for these, so none can happen without a record. It writes
 * to the audit log and nowhere else: no read state, no presence, no thread participant.
 */
@Injectable()
export class ConversationAuditService {
  /** Direct and group conversations of the people a name matches, newest first. */
  async find(
    authUserId: string,
    orgId: string,
    search: string | undefined,
  ): Promise<AuditableConversationsResponse> {
    await requireOrgPermission(authUserId, orgId, 'messages.audit');
    const term = toSearchTerm(typeof search === 'string' ? search.slice(0, 100) : '');
    if (!term) return { conversations: [], hasMore: false };
    const supabase = createSupabaseServiceClient();
    const like = `%${term}%`;
    // Suspended and removed people too: they may be why someone is looking.
    const people = rowsOf(
      await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .or(`display_name.ilike.${like},first_name.ilike.${like},last_name.ilike.${like}`)
        .limit(MAX_PEOPLE + 1)
        .returns<Array<{ id: string }>>(),
    );
    if (!people.length) return { conversations: [], hasMore: false };
    const memberships = rowsOf(
      await supabase
        .from('channel_members')
        .select('channel_id, channel:channels!inner(id, kind, status, updated_at)')
        .eq('org_id', orgId)
        .in(
          'profile_id',
          people.slice(0, MAX_PEOPLE).map((person) => person.id),
        )
        .in('channel.kind', DIRECT_KINDS)
        .is('channel.deleted_at', null)
        .order('joined_at', { ascending: false })
        .limit(MAX_MEMBERSHIPS)
        .returns<Array<{ channel_id: string; channel: ChannelRow }>>(),
    );
    const channels = [
      ...new Map(memberships.map((row) => [row.channel_id, row.channel])).values(),
    ];
    const conversations = await this.describe(
      supabase,
      orgId,
      channels.slice(0, MAX_CONVERSATIONS),
    );
    return {
      conversations: conversations.sort((a, b) =>
        (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''),
      ),
      hasMore:
        channels.length > MAX_CONVERSATIONS ||
        people.length > MAX_PEOPLE ||
        memberships.length === MAX_MEMBERSHIPS,
    };
  }

  /** A page of a conversation, with edits and deletions, after recording who and why. */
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
    const supabase = createSupabaseServiceClient();
    const { data: channel, error } = await supabase
      .from('channels')
      .select('id, kind, status')
      .eq('org_id', orgId)
      .eq('id', channelId)
      .in('kind', DIRECT_KINDS)
      .is('deleted_at', null)
      .maybeSingle<ChannelRow>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!channel) throw new NotFoundException('Conversation not found');
    const [conversation] = await this.describe(supabase, orgId, [channel]);

    // Before anything is read: an audit that can't be recorded doesn't happen.
    await this.record(supabase, {
      orgId,
      accountId,
      reason,
      conversation: conversation!,
    });

    let query = supabase
      .from('messages')
      .select(
        'id, sender_profile_id, type, created_at, thread_parent_id, is_hidden, deleted_at, deleted_by, content_purged_at',
      )
      .eq('org_id', orgId)
      .eq('channel_id', channelId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE + 1);
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const found = rowsOf(await query.returns<MessageRow[]>());
    const page = found.slice(0, PAGE_SIZE);
    const oldest = page.at(-1);
    return {
      conversation: conversation!,
      messages: await this.hydrate(supabase, orgId, [...page].reverse()),
      nextCursor:
        found.length > PAGE_SIZE && oldest ? `${oldest.created_at}|${oldest.id}` : null,
    };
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
        participants: input.conversation.participants.map((person) => person.displayName),
      },
    });
  }

  private async describe(
    supabase: SupabaseServiceClient,
    orgId: string,
    channels: ChannelRow[],
  ): Promise<AuditableConversation[]> {
    if (!channels.length) return [];
    const members = rowsOf(
      await supabase
        .from('channel_members')
        .select('channel_id, profile_id')
        .eq('org_id', orgId)
        .in(
          'channel_id',
          channels.map((channel) => channel.id),
        )
        .is('deleted_at', null)
        .returns<Array<{ channel_id: string; profile_id: string }>>(),
    );
    const [people, latest] = await Promise.all([
      this.people(
        supabase,
        orgId,
        members.map((member) => member.profile_id),
      ),
      Promise.all(
        channels.map(async (channel) => {
          const [row] = rowsOf(
            await supabase
              .from('messages')
              .select('created_at')
              .eq('org_id', orgId)
              .eq('channel_id', channel.id)
              .order('created_at', { ascending: false })
              .limit(1)
              .returns<Array<{ created_at: string }>>(),
          );
          return row?.created_at ?? null;
        }),
      ),
    ]);
    return channels.map((channel, index) => ({
      channelId: channel.id,
      kind: channel.kind,
      status: channel.status === 'archived' ? 'archived' : 'active',
      participants: members
        .filter((member) => member.channel_id === channel.id)
        .flatMap((member) => people.get(member.profile_id) ?? []),
      lastMessageAt: latest[index] ?? null,
    }));
  }

  private async people(supabase: SupabaseServiceClient, orgId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length)
      return new Map<string, AuditableConversation['participants'][0]>();
    const rows = rowsOf(
      await supabase
        .from('profiles')
        .select('id, kind, display_name, first_name, last_name')
        .eq('org_id', orgId)
        .in('id', unique)
        .returns<PersonRow[]>(),
    );
    return new Map(
      rows.map((row) => [
        row.id,
        { id: row.id, kind: row.kind, displayName: participantDisplayName(row) },
      ]),
    );
  }

  private async hydrate(
    supabase: SupabaseServiceClient,
    orgId: string,
    rows: MessageRow[],
  ): Promise<AuditedMessage[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const payloads = new Map<string, Payload>();
    const filesIn = async (table: 'channel_files' | 'channel_media') =>
      rowsOf(
        await supabase
          .from(table)
          .select('message_id, name, url')
          .in('message_id', ids)
          .returns<Array<{ message_id: string; name: string | null; url: string }>>(),
      );
    const [people, revisions, files, media, reactions] = await Promise.all([
      this.people(
        supabase,
        orgId,
        rows.flatMap((row) => [
          row.sender_profile_id,
          ...(row.deleted_by ? [row.deleted_by] : []),
        ]),
      ),
      supabase
        .from('message_revisions')
        .select('message_id, payload, created_at')
        .in('message_id', ids)
        .order('created_at', { ascending: true })
        .returns<Array<{ message_id: string; payload: Payload; created_at: string }>>()
        .then(rowsOf),
      filesIn('channel_files'),
      filesIn('channel_media'),
      supabase
        .from('message_reactions')
        .select('message_id, emoji')
        .in('message_id', ids)
        .is('deleted_at', null)
        .returns<Array<{ message_id: string; emoji: string }>>()
        .then(rowsOf),
      ...[...new Set(rows.map((row) => row.type))].map(async (type) => {
        const table = TYPE_TABLE[type];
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

    const attachments = [...files, ...media].map((file) => ({
      messageId: file.message_id,
      name: file.name || 'File',
      path: file.url,
    }));
    for (const row of rows) {
      const payload = payloads.get(row.id);
      if (row.type !== 'audio-recording' || !payload) continue;
      const path = payload.storagePath ?? payload.url;
      if (typeof path === 'string')
        attachments.push({ messageId: row.id, name: 'Voice message', path });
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
        sender: people.get(row.sender_profile_id) ?? {
          id: row.sender_profile_id,
          displayName: 'Someone',
          kind: 'unknown',
        },
        type: row.type,
        createdAt: row.created_at,
        text: auditText(payloads.get(row.id)),
        attachments: attachments
          .filter((file) => file.messageId === row.id)
          .map((file) => ({ name: file.name, url: urls.get(file.path) ?? null })),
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
