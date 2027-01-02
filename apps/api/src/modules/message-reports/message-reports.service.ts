import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AUDIT_SESSION_MINUTES,
  MESSAGE_REPORT_ACTIONS,
  MESSAGE_REPORT_NOTE_MAX_LENGTH,
  isMessageReportReason,
  isPostingPauseHours,
  type MemberRestrictionVM,
  type MessageReportAction,
  type MessageReportDetailVM,
  type MessageReportEventKind,
  type MessageReportOutcome,
  type MessageReportReason,
  type MessageReportReceipt,
  type MessageReportVM,
  type ModerationPersonVM,
  type ModerationQueueResponse,
  type OrgAccessVM,
  type OrgPermissionKey,
  type RoleKey,
} from '@iconicedu/shared-types';
import { publishActivityEvent } from '@iconicedu/api/lib/activity-feed/activity-publisher';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import {
  loadAccountRoles,
  loadOrgAccess,
  requireOrgPermission,
} from '@iconicedu/api/lib/auth/org-access';
import { readableByAuditor } from '@iconicedu/api/lib/messages/auditable-messages';
import {
  copyMessages,
  type EvidenceSource,
  type MessageEvidence,
} from '@iconicedu/api/lib/messages/message-evidence';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { listPermissionHolders } from '@iconicedu/api/lib/org/permission-holders';
import { enforceRateLimit } from '@iconicedu/api/lib/org/rate-limit';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';

/** Messages kept on each side of the reported one. */
const CONTEXT_EACH_SIDE = 5;
const OPEN_LIMIT = 500;
const CLOSED_LIMIT = 100;
const RESTRICTION_LIMIT = 200;
const SNIPPET_LENGTH = 160;
const FILES_BUCKET = 'channel-files';
const FILE_URL_SECONDS = 10 * 60;

type ReportRow = {
  id: string;
  org_id: string;
  channel_id: string | null;
  message_id: string | null;
  reporter_profile_id: string | null;
  subject_profile_id: string | null;
  reason: MessageReportReason;
  note: string | null;
  is_confidential: boolean;
  evidence: MessageEvidence[];
  evidence_purged_at: string | null;
  status: 'open' | 'closed';
  outcome: MessageReportOutcome | null;
  created_at: string;
  closed_at: string | null;
};
const REPORT_COLUMNS =
  'id, org_id, channel_id, message_id, reporter_profile_id, subject_profile_id, reason, note, is_confidential, evidence, evidence_purged_at, status, outcome, created_at, closed_at';

type PersonRow = {
  id: string;
  account_id: string | null;
  kind: string | null;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};

type VisibleMessage = EvidenceSource & {
  channel_id: string;
  thread_parent_id: string | null;
};
const VISIBLE_COLUMNS =
  'id, channel_id, sender_profile_id, type, created_at, thread_parent_id';

/** Whose view of the conversation is copied: the reporter's own, or an auditor's. */
type MessageReader =
  | SupabaseServiceClient
  | ReturnType<typeof createSupabaseSessionClient>;

type Moderator = { access: OrgAccessVM; profileId: string };

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** Who may handle a report: confidential ones have their own, smaller group. */
export function reportPermission(isConfidential: boolean): OrgPermissionKey {
  return isConfidential ? 'support.confidential' : 'messages.moderate';
}

/**
 * Whether someone may pause or suspend a person with these roles. Owners can't be, and
 * only an owner may act on an admin or a member of staff.
 */
export function mayRestrict(
  actorRoles: readonly RoleKey[],
  subjectRoles: readonly RoleKey[],
): boolean {
  if (subjectRoles.includes('owner')) return false;
  if (subjectRoles.includes('admin') || subjectRoles.includes('staff')) {
    return actorRoles.includes('owner');
  }
  return true;
}

export function parseReportNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('The note must be text');
  const note = value.trim();
  if (note.length > MESSAGE_REPORT_NOTE_MAX_LENGTH) {
    throw new BadRequestException(
      `Keep the note under ${MESSAGE_REPORT_NOTE_MAX_LENGTH} characters`,
    );
  }
  return note || null;
}

export function parseReportAction(body: unknown): MessageReportAction {
  const { action, hours } = (body ?? {}) as { action?: unknown; hours?: unknown };
  if (!(MESSAGE_REPORT_ACTIONS as readonly unknown[]).includes(action)) {
    throw new BadRequestException('Choose one of the listed actions');
  }
  if (action !== 'pause') return { action } as MessageReportAction;
  if (!isPostingPauseHours(hours)) {
    throw new BadRequestException('Choose how long to pause posting');
  }
  return { action, hours };
}

function snippetOf(row: ReportRow): string | null {
  const text = row.evidence.find((item) => item.id === row.message_id)?.text;
  const flat = text?.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH - 1)}…` : flat;
}

/** An error the database functions raise in words meant for the person acting. */
function raise(error: { code?: string; message: string }): never {
  if (error.code === 'P0001') throw new ConflictException(error.message);
  if (error.code === 'P0002') throw new NotFoundException(error.message);
  throw new InternalServerErrorException(error.message);
}

/**
 * Reports and moderation (ADR-028 §5, §10). Reporting needs only to be able to read the
 * message. A report someone may not handle, or that is about them, is "not found" to them.
 */
@Injectable()
export class MessageReportsService {
  private readonly logger = new Logger(MessageReportsService.name);

  async report(
    authUserId: string,
    accessToken: string,
    body: Record<string, unknown> | undefined,
  ): Promise<MessageReportReceipt> {
    const { orgId, profileId, messageId, reason } = body ?? {};
    if (
      typeof orgId !== 'string' ||
      typeof profileId !== 'string' ||
      typeof messageId !== 'string'
    ) {
      throw new BadRequestException('orgId, profileId and messageId are required');
    }
    if (!isMessageReportReason(reason)) {
      throw new BadRequestException('Choose why you are reporting this message');
    }
    const note = parseReportNote(body?.note);
    const supabase = createSupabaseServiceClient();
    const actor = await resolveActingProfile({ supabase, authUserId, orgId, profileId });

    // Read as the reporter, so row-level security decides what they may report and which
    // of the messages around it may be copied.
    const session = createSupabaseSessionClient(accessToken);
    const { data: message, error } = await session
      .from('messages')
      .select(VISIBLE_COLUMNS)
      .eq('org_id', orgId)
      .eq('id', messageId)
      .is('deleted_at', null)
      .maybeSingle<VisibleMessage>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!message) throw new NotFoundException('Message not found');
    const [subject] = await this.people(supabase, orgId, [message.sender_profile_id]);
    if (
      message.sender_profile_id === profileId ||
      subject?.account_id === actor.accountId
    ) {
      throw new BadRequestException(
        'You can’t report your own message. Delete it instead.',
      );
    }
    await enforceRateLimit(supabase, actor.accountId, 'message.report');

    return this.submit(supabase, session, {
      orgId,
      profileId,
      message,
      subjectAccountId: subject?.account_id ?? null,
      reason,
      note,
    });
  }

  /**
   * An auditor's report (ADR-028 §5). They aren't in the conversation, so row-level
   * security can't decide what they may report: it must be one they have audited, which is
   * on record. A deleted message can be flagged too, since auditors still see it. Not rate
   * limited: only trusted staff get here.
   */
  async flagAudited(
    authUserId: string,
    input: {
      orgId: string;
      channelId: string;
      messageId: string;
      body: Record<string, unknown> | undefined;
    },
  ): Promise<MessageReportReceipt> {
    const { orgId, channelId, messageId, body } = input;
    const { accountId } = await requireOrgPermission(authUserId, orgId, 'messages.audit');
    const reason = body?.reason;
    if (!isMessageReportReason(reason)) {
      throw new BadRequestException('Choose why you are flagging this message');
    }
    const note = parseReportNote(body?.note);
    const supabase = createSupabaseServiceClient();
    const audited = rowsOf(
      await supabase
        .from('audit_events')
        .select('id')
        .eq('org_id', orgId)
        .eq('actor_account_id', accountId)
        .eq('action', 'conversation.audited')
        .eq('target_id', channelId)
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    if (!audited.length) {
      throw new ForbiddenException('Open the audit of this conversation first');
    }
    const { data: message, error } = await supabase
      .from('messages')
      .select(VISIBLE_COLUMNS)
      .eq('org_id', orgId)
      .eq('channel_id', channelId)
      .eq('id', messageId)
      .is('content_purged_at', null)
      .maybeSingle<VisibleMessage>();
    if (error) throw new InternalServerErrorException(error.message);
    const readable = async (rows: EvidenceSource[]) => {
      if (!(await this.isSupport(supabase, channelId))) return rows;
      const ids = await readableByAuditor(
        supabase,
        orgId,
        authUserId,
        rows.map((row) => row.id),
      );
      return rows.filter((row) => ids.has(row.id));
    };
    // What the audit leaves out can't be flagged, and never goes into a report's copy.
    if (!message || !(await readable([message])).length)
      throw new NotFoundException('Message not found');
    const [subject] = await this.people(supabase, orgId, [message.sender_profile_id]);
    if (subject?.account_id === accountId) {
      throw new BadRequestException('You can’t flag your own message');
    }
    return this.submit(supabase, supabase, {
      orgId,
      profileId: await this.profileOf(supabase, orgId, accountId),
      message,
      subjectAccountId: subject?.account_id ?? null,
      reason,
      note,
      readable,
    });
  }

  /** Copies the message and those around it that `reader` can see, and tells the handlers. */
  private async submit(
    supabase: SupabaseServiceClient,
    reader: MessageReader,
    input: {
      orgId: string;
      profileId: string;
      message: VisibleMessage;
      subjectAccountId: string | null;
      reason: MessageReportReason;
      note: string | null;
      /** Leaves out what `reader` returns but the reporter may not see. */
      readable?: (rows: EvidenceSource[]) => Promise<EvidenceSource[]>;
    },
  ): Promise<MessageReportReceipt> {
    const { orgId, profileId, message, subjectAccountId, reason, note } = input;
    const around = await this.withContext(supabase, reader, message);
    const messageId = message.id;
    const evidence = await copyMessages(
      supabase,
      input.readable ? await input.readable(around) : around,
    );
    const { isConfidential, handlers } = await this.route(supabase, {
      orgId,
      messageId,
      reason,
      subjectAccountId,
    });
    const { data, error: reportError } = await supabase
      .rpc('report_message', {
        p_org_id: orgId,
        p_message_id: messageId,
        p_reporter_profile_id: profileId,
        p_reason: reason,
        p_note: note,
        p_is_confidential: isConfidential,
        p_evidence: evidence,
      })
      .single<{ report_id: string; is_new: boolean }>();
    if (reportError) raise(reportError);
    if (data?.is_new) {
      if (!handlers.length) {
        this.logger.warn(`report ${data.report_id} has nobody to handle it`);
      }
      await this.notify(supabase, {
        orgId,
        reportId: data.report_id,
        isChildSafety: reason === 'child_safety',
        recipientIds: handlers.map((holder) => holder.profileId),
      });
    }
    return { reported: true };
  }

  private async isSupport(supabase: SupabaseServiceClient, channelId: string) {
    const { data, error } = await supabase
      .from('channels')
      .select('purpose')
      .eq('id', channelId)
      .maybeSingle<{ purpose: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    return data?.purpose === 'support';
  }

  /** The messages either side of it that the reader can see, in time order. */
  private async withContext(
    supabase: SupabaseServiceClient,
    reader: MessageReader,
    message: VisibleMessage,
  ): Promise<EvidenceSource[]> {
    const threadId =
      message.thread_parent_id ??
      ((await this.isSupport(supabase, message.channel_id)) ? message.id : null);
    const near = (side: 'before' | 'after') => {
      let query = reader
        .from('messages')
        .select(VISIBLE_COLUMNS)
        .eq('channel_id', message.channel_id)
        .is('deleted_at', null)
        .neq('id', message.id);
      // Side by side in a support channel are different families' questions, so only the
      // same thread counts as context there.
      query = threadId
        ? query.or(`thread_parent_id.eq.${threadId},id.eq.${threadId}`)
        : query.is('thread_parent_id', null);
      query =
        side === 'before'
          ? query.lte('created_at', message.created_at)
          : query.gt('created_at', message.created_at);
      return query
        .order('created_at', { ascending: side === 'after' })
        .limit(CONTEXT_EACH_SIDE)
        .returns<VisibleMessage[]>();
    };
    const [before, after] = await Promise.all([near('before'), near('after')]);
    return [...rowsOf(before).reverse(), message, ...rowsOf(after)];
  }

  /**
   * Who handles it. Never the person it is about; if that leaves nobody to handle a
   * confidential report, it goes to the other moderators rather than to no one.
   */
  private async route(
    supabase: SupabaseServiceClient,
    input: {
      orgId: string;
      messageId: string;
      reason: MessageReportReason;
      subjectAccountId: string | null;
    },
  ) {
    const holders = async (isConfidential: boolean) =>
      (
        await listPermissionHolders(supabase, input.orgId, [
          reportPermission(isConfidential),
        ])
      ).filter((holder) => holder.accountId !== input.subjectAccountId);
    const { data, error } = await supabase
      .from('support_request_messages')
      .select('request:support_requests!inner(category)')
      .eq('message_id', input.messageId)
      .maybeSingle<{ request: { category: string } }>();
    if (error) throw new InternalServerErrorException(error.message);
    // The rest of the team must not learn of a confidential request from a report of it.
    const isPrivateRequest = data?.request.category === 'confidential';
    if (isPrivateRequest || input.reason === 'child_safety') {
      const handlers = await holders(true);
      if (handlers.length || isPrivateRequest) return { isConfidential: true, handlers };
    }
    return { isConfidential: false, handlers: await holders(false) };
  }

  /** Says that there is a report, and nothing about it: these reach lock screens. */
  private async notify(
    supabase: SupabaseServiceClient,
    input: {
      orgId: string;
      reportId: string;
      isChildSafety: boolean;
      recipientIds: string[];
    },
  ) {
    await Promise.all(
      input.recipientIds.map((userId) =>
        publishActivityEvent({
          supabase,
          orgId: input.orgId,
          eventType: 'message.reported',
          sourceKind: 'system',
          scope: { kind: 'user', userId },
          audienceRules: [{ kind: 'users_only', userIds: [userId] }],
          payload: { reportId: input.reportId, isChildSafety: input.isChildSafety },
          dedupeKey: `message.reported:${input.reportId}:${userId}`,
        }),
      ),
    );
  }

  // ─── Moderation ───

  private async moderator(authUserId: string, orgId: unknown): Promise<Moderator> {
    if (typeof orgId !== 'string' || !orgId) {
      throw new BadRequestException('orgId is required');
    }
    const access = await loadOrgAccess(authUserId, orgId);
    if (
      ![false, true].some((level) => access.permissions.includes(reportPermission(level)))
    )
      throw new ForbiddenException('Moderate messages permission required');
    return {
      access,
      profileId: await this.profileOf(
        createSupabaseServiceClient(),
        orgId,
        access.accountId,
      ),
    };
  }

  /** The profile someone acts as: their first in the organization. */
  private async profileOf(
    supabase: SupabaseServiceClient,
    orgId: string,
    accountId: string,
  ): Promise<string> {
    const [profile] = rowsOf(
      await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .eq('account_id', accountId)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    if (!profile) throw new ForbiddenException('Profile not found');
    return profile.id;
  }

  async queue(
    authUserId: string,
    orgId: string,
    view: string | undefined,
  ): Promise<ModerationQueueResponse> {
    const { access } = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const levels = [false, true].filter((level) =>
      access.permissions.includes(reportPermission(level)),
    );
    const load = async (status: 'open' | 'closed') =>
      rowsOf(
        await supabase
          .from('message_reports')
          .select(REPORT_COLUMNS)
          .eq('org_id', orgId)
          .eq('status', status)
          .in('is_confidential', levels)
          .order(status === 'open' ? 'created_at' : 'closed_at', { ascending: false })
          .limit(status === 'open' ? OPEN_LIMIT : CLOSED_LIMIT)
          .returns<ReportRow[]>(),
      );
    const [open, closed] = await Promise.all([
      load('open'),
      view === 'closed' ? load('closed') : [],
    ]);
    const people = await this.peopleById(supabase, orgId, [...open, ...closed]);
    const visible = (rows: ReportRow[]) =>
      rows.filter((row) => !this.isAbout(row, people, access.accountId));
    const openRows = visible(open);
    const rows = view === 'closed' ? visible(closed) : openRows;
    return {
      reports: await this.describe(supabase, rows, openRows, people),
      openCount: openRows.length,
    };
  }

  async detail(
    authUserId: string,
    orgId: string,
    reportId: string,
  ): Promise<MessageReportDetailVM> {
    const moderator = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    return this.detailOf(
      supabase,
      moderator,
      await this.requireReport(supabase, moderator, reportId),
    );
  }

  async act(
    authUserId: string,
    orgId: string,
    reportId: string,
    body: unknown,
  ): Promise<MessageReportDetailVM> {
    const action = parseReportAction(body);
    const moderator = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const row = await this.requireReport(supabase, moderator, reportId);
    if (action.action === 'pause' || action.action === 'suspend') {
      const may = await this.mayActOnSubject(supabase, moderator, row);
      if (action.action === 'pause' ? !may.canPause : !may.canSuspend) {
        throw new ForbiddenException(
          action.action === 'suspend' && may.canPause
            ? 'Suspending someone also needs the Remove people permission'
            : 'Only an owner can do this to a member of staff, and nobody can do it to an owner',
        );
      }
    }
    const { error } = await supabase.rpc('act_on_message_report', {
      p_report_id: row.id,
      p_actor_profile_id: moderator.profileId,
      p_action: action.action,
      p_hours: action.action === 'pause' ? action.hours : null,
    });
    if (error) raise(error);
    return this.detailOf(
      supabase,
      moderator,
      await this.requireReport(supabase, moderator, reportId),
    );
  }

  /** Everyone who can't post for now, and suspended accounts. */
  async restrictions(authUserId: string, orgId: string): Promise<MemberRestrictionVM[]> {
    const { access } = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const [pauses, suspended] = await Promise.all([
      supabase
        .from('posting_restrictions')
        .select('account_id, ends_at')
        .eq('org_id', orgId)
        .is('lifted_at', null)
        .gt('ends_at', new Date().toISOString())
        .order('ends_at', { ascending: true })
        .limit(RESTRICTION_LIMIT)
        .returns<Array<{ account_id: string; ends_at: string }>>()
        .then(rowsOf),
      supabase
        .from('accounts')
        .select('id')
        .eq('org_id', orgId)
        .eq('status', 'suspended')
        .is('deleted_at', null)
        .limit(RESTRICTION_LIMIT)
        .returns<Array<{ id: string }>>()
        .then(rowsOf),
    ]);
    const accountIds = [
      ...new Set([
        ...pauses.map((row) => row.account_id),
        ...suspended.map((row) => row.id),
      ]),
    ];
    if (!accountIds.length) return [];
    const profiles = rowsOf(
      await supabase
        .from('profiles')
        .select('account_id, display_name, first_name, last_name')
        .eq('org_id', orgId)
        .in('account_id', accountIds)
        .order('created_at', { ascending: true })
        .returns<Array<PersonRow & { account_id: string }>>(),
    );
    const names = new Map<string, string>();
    for (const row of profiles) {
      if (!names.has(row.account_id))
        names.set(row.account_id, participantDisplayName(row));
    }
    const mayLift = new Map(
      await Promise.all(
        accountIds.map(
          async (id) =>
            [
              id,
              id !== access.accountId &&
                mayRestrict(access.roles, await loadAccountRoles(supabase, orgId, id)),
            ] as const,
        ),
      ),
    );
    const nameOf = (id: string) => names.get(id) ?? 'Former member';
    return [
      ...suspended.map(({ id }) => ({
        accountId: id,
        displayName: nameOf(id),
        kind: 'suspension' as const,
        endsAt: null,
        canLift: mayLift.get(id) === true && access.permissions.includes('users.remove'),
      })),
      ...pauses.map((row) => ({
        accountId: row.account_id,
        displayName: nameOf(row.account_id),
        kind: 'pause' as const,
        endsAt: row.ends_at,
        canLift: mayLift.get(row.account_id) === true,
      })),
    ];
  }

  async lift(
    authUserId: string,
    orgId: string,
    accountId: string,
    kind: unknown,
  ): Promise<MemberRestrictionVM[]> {
    if (kind !== 'pause' && kind !== 'suspension') {
      throw new BadRequestException('Choose what to lift');
    }
    const { profileId } = await this.moderator(authUserId, orgId);
    const current = (await this.restrictions(authUserId, orgId)).find(
      (item) => item.accountId === accountId && item.kind === kind,
    );
    // Already lifted, or run out: the list they get back says so.
    if (current && !current.canLift) {
      throw new ForbiddenException('Ask an owner to lift this');
    }
    if (current) {
      const { error } = await createSupabaseServiceClient().rpc(
        'lift_member_restriction',
        {
          p_org_id: orgId,
          p_account_id: accountId,
          p_actor_profile_id: profileId,
          p_kind: kind,
        },
      );
      if (error) raise(error);
    }
    return this.restrictions(authUserId, orgId);
  }

  private async requireReport(
    supabase: SupabaseServiceClient,
    { access }: Moderator,
    reportId: string,
  ): Promise<ReportRow> {
    const { data: row, error } = await supabase
      .from('message_reports')
      .select(REPORT_COLUMNS)
      .eq('org_id', access.orgId)
      .eq('id', reportId)
      .maybeSingle<ReportRow>();
    if (error) throw new InternalServerErrorException(error.message);
    if (row && access.permissions.includes(reportPermission(row.is_confidential))) {
      const people = await this.peopleById(supabase, access.orgId, [row]);
      if (!this.isAbout(row, people, access.accountId)) return row;
    }
    throw new NotFoundException('Report not found');
  }

  /** People don't handle reports about themselves. */
  private isAbout(
    row: ReportRow,
    people: ReadonlyMap<string, PersonRow>,
    accountId: string,
  ): boolean {
    return (
      row.subject_profile_id !== null &&
      people.get(row.subject_profile_id)?.account_id === accountId
    );
  }

  private async mayActOnSubject(
    supabase: SupabaseServiceClient,
    { access }: Moderator,
    row: ReportRow,
  ): Promise<{ canPause: boolean; canSuspend: boolean }> {
    const subject = row.subject_profile_id
      ? (await this.people(supabase, row.org_id, [row.subject_profile_id]))[0]
      : null;
    if (!subject?.account_id) return { canPause: false, canSuspend: false };
    const canPause = mayRestrict(
      access.roles,
      await loadAccountRoles(supabase, row.org_id, subject.account_id),
    );
    return {
      canPause,
      canSuspend: canPause && access.permissions.includes('users.remove'),
    };
  }

  private async people(
    supabase: SupabaseServiceClient,
    orgId: string,
    ids: Array<string | null>,
  ): Promise<PersonRow[]> {
    const unique = [...new Set(ids)].filter((id): id is string => id !== null);
    if (!unique.length) return [];
    return rowsOf(
      await supabase
        .from('profiles')
        .select('id, account_id, kind, display_name, first_name, last_name')
        .eq('org_id', orgId)
        .in('id', unique)
        .returns<PersonRow[]>(),
    );
  }

  private async peopleById(
    supabase: SupabaseServiceClient,
    orgId: string,
    rows: ReportRow[],
  ) {
    const people = await this.people(
      supabase,
      orgId,
      rows.flatMap((row) => [row.subject_profile_id, row.reporter_profile_id]),
    );
    return new Map(people.map((person) => [person.id, person]));
  }

  private async describe(
    supabase: SupabaseServiceClient,
    rows: ReportRow[],
    openRows: ReportRow[],
    people: ReadonlyMap<string, PersonRow>,
  ): Promise<MessageReportVM[]> {
    if (!rows.length) return [];
    const channels = new Map(
      rowsOf(
        await supabase
          .from('channels')
          .select('id, kind, topic')
          .in('id', [...new Set(rows.flatMap((row) => row.channel_id ?? []))])
          .returns<
            Array<{
              id: string;
              kind: 'dm' | 'group_dm' | 'channel';
              topic: string | null;
            }>
          >(),
      ).map((channel) => [channel.id, channel]),
    );
    const personOf = (id: string | null): ModerationPersonVM => {
      const row = id ? people.get(id) : undefined;
      return {
        profileId: row?.id ?? null,
        displayName: row ? participantDisplayName(row) : 'Former member',
        kind: row?.kind ?? null,
      };
    };
    return rows.map((row) => {
      const channel = row.channel_id ? channels.get(row.channel_id) : undefined;
      return {
        id: row.id,
        reason: row.reason,
        isConfidential: row.is_confidential,
        status: row.status,
        outcome: row.outcome,
        conversation: channel
          ? {
              kind: channel.kind,
              label:
                channel.kind === 'dm'
                  ? 'Direct message'
                  : channel.kind === 'group_dm'
                    ? 'Group message'
                    : (channel.topic ?? 'Channel'),
            }
          : null,
        subject: personOf(row.subject_profile_id),
        reporter: personOf(row.reporter_profile_id),
        snippet: snippetOf(row),
        createdAt: row.created_at,
        closedAt: row.closed_at,
        otherReports: openRows.filter(
          (other) =>
            other.id !== row.id &&
            row.message_id !== null &&
            other.message_id === row.message_id,
        ).length,
      };
    });
  }

  private async detailOf(
    supabase: SupabaseServiceClient,
    moderator: Moderator,
    row: ReportRow,
  ): Promise<MessageReportDetailVM> {
    const [open, events, message] = await Promise.all([
      row.message_id
        ? supabase
            .from('message_reports')
            .select(REPORT_COLUMNS)
            .eq('message_id', row.message_id)
            .eq('status', 'open')
            .in(
              'is_confidential',
              [false, true].filter((level) =>
                moderator.access.permissions.includes(reportPermission(level)),
              ),
            )
            .returns<ReportRow[]>()
            .then(rowsOf)
        : [],
      supabase
        .from('message_report_events')
        .select('id, kind, actor_profile_id, details, created_at')
        .eq('report_id', row.id)
        .order('created_at', { ascending: true })
        .returns<
          Array<{
            id: string;
            kind: MessageReportEventKind;
            actor_profile_id: string | null;
            details: Record<string, unknown>;
            created_at: string;
          }>
        >()
        .then(rowsOf),
      row.message_id
        ? supabase
            .from('messages')
            .select('deleted_at')
            .eq('id', row.message_id)
            .maybeSingle<{ deleted_at: string | null }>()
        : { data: null, error: null },
    ]);
    if (message.error) throw new InternalServerErrorException(message.error.message);
    const [described] = await this.describe(
      supabase,
      [row],
      open,
      await this.peopleById(supabase, row.org_id, [row]),
    );
    // Before anything private is returned: reading one that can't be recorded doesn't happen.
    if (described!.conversation?.kind !== 'channel') {
      await this.recordRead(supabase, moderator, row.id);
    }
    const names = new Map(
      (
        await this.people(
          supabase,
          row.org_id,
          events.map((event) => event.actor_profile_id),
        )
      ).map((person) => [person.id, participantDisplayName(person)]),
    );
    const urls = await this.signedUrls(
      supabase,
      row.evidence.flatMap((item) => item.attachments.map((file) => file.path)),
    );
    return {
      ...described!,
      note: row.note,
      messages: row.evidence.map((item) => ({
        id: item.id,
        isReported: item.id === row.message_id,
        senderName: item.senderName,
        createdAt: item.createdAt,
        text: item.text,
        attachments: item.attachments.map((file) => ({
          name: file.name,
          url: urls.get(file.path) ?? null,
        })),
      })),
      isErased: row.evidence_purged_at !== null,
      isMessageDeleted: !message.data || message.data.deleted_at !== null,
      events: events.map((event) => ({
        id: event.id,
        kind: event.kind,
        actorName: event.actor_profile_id
          ? (names.get(event.actor_profile_id) ?? null)
          : null,
        details: event.details,
        createdAt: event.created_at,
      })),
      ...(row.status === 'open'
        ? await this.mayActOnSubject(supabase, moderator, row)
        : { canPause: false, canSuspend: false }),
    };
  }

  /** A report shows part of a private conversation, so opening one is recorded like an audit. */
  private async recordRead(
    supabase: SupabaseServiceClient,
    { access }: Moderator,
    reportId: string,
  ) {
    const recent = rowsOf(
      await supabase
        .from('audit_events')
        .select('id')
        .eq('org_id', access.orgId)
        .eq('actor_account_id', access.accountId)
        .eq('action', 'message_report.viewed')
        .eq('target_id', reportId)
        .gte(
          'occurred_at',
          new Date(Date.now() - AUDIT_SESSION_MINUTES * 60_000).toISOString(),
        )
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    if (recent.length) return;
    await recordOrgAuditEvent(supabase, {
      orgId: access.orgId,
      actorAccountId: access.accountId,
      action: 'message_report.viewed',
      targetType: 'message_report',
      targetId: reportId,
    });
  }

  private async signedUrls(supabase: SupabaseServiceClient, paths: string[]) {
    const urls = new Map<string, string>();
    const toSign = [...new Set(paths)].filter((path) => {
      if (!/^https?:\/\//i.test(path)) return true;
      urls.set(path, path);
      return false;
    });
    if (!toSign.length) return urls;
    const { data } = await supabase.storage
      .from(FILES_BUCKET)
      .createSignedUrls(toSign, FILE_URL_SECONDS);
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
    }
    return urls;
  }
}
