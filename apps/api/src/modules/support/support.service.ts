import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  SUPPORT_NOTE_MAX_LENGTH,
  SUPPORT_QUEUE_VIEWS,
  isSupportQueueView,
  isSupportRequestCategory,
  supportTopicsFor,
  isSupportRequestPriority,
  platformFeatureFlagKeys,
  type MySupportRequestVM,
  type OrgAccessVM,
  type SupportPersonVM,
  type SupportQueueResponse,
  type SupportQueueView,
  type SupportRequestCategory,
  type SupportRequestDetailVM,
  type SupportRequestEventKind,
  type SupportRequestPriority,
  type SupportRequestStatus,
  type SupportRequestUpdatePayload,
  type SupportRequestVM,
  type SupportStaffVM,
} from '@iconicedu/shared-types';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { loadOrgAccess, resolveAccountAccess } from '@iconicedu/api/lib/auth/org-access';
import {
  assertMayHoldSomewhere,
  holdsPermissionOn,
  mayAnswerSupportRequest,
  supportRequestsOpenTo,
} from '@iconicedu/api/lib/auth/team-access';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';
import { isDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { publishSupportRoutedNotices } from '@iconicedu/api/lib/support/support-notifications';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { auditText } from '@iconicedu/api/modules/conversation-audit/conversation-audit.service';

const ACTIVE_LIMIT = 500;
const RESOLVED_LIMIT = 100;
const MY_LIMIT = 50;
const SNIPPET_LENGTH = 160;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_ORDER: Record<SupportRequestStatus, number> = {
  new: 0,
  open: 1,
  waiting: 2,
  resolved: 3,
};
const PRIORITY_ORDER: Record<SupportRequestPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export type SupportRequestRow = {
  id: string;
  org_id: string;
  channel_id: string;
  root_message_id: string | null;
  requester_profile_id: string;
  status: SupportRequestStatus;
  category: SupportRequestCategory;
  priority: SupportRequestPriority;
  assignee_profile_id: string | null;
  continued_from_request_id: string | null;
  first_response_at: string | null;
  last_requester_message_at: string | null;
  last_staff_message_at: string | null;
  resolved_at: string | null;
  created_at: string;
};

const REQUEST_COLUMNS =
  'id, org_id, channel_id, root_message_id, requester_profile_id, status, category, priority, assignee_profile_id, continued_from_request_id, first_response_at, last_requester_message_at, last_staff_message_at, resolved_at, created_at';

type PersonRow = {
  id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
};

type StaffContext = {
  authUserId: string;
  access: OrgAccessVM;
  profileId: string;
  confidential: boolean;
};

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** Only absolute URLs: uploaded avatars are signed elsewhere, and a list doesn't need them. */
export function avatarOf(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function personOf(row: PersonRow | undefined, profileId: string): SupportPersonVM {
  return {
    profileId,
    displayName: row ? participantDisplayName(row) : 'Former member',
    avatarUrl: avatarOf(row?.avatar_url ?? null),
  };
}

function snippetOf(text: string | null): string | null {
  const flat = text?.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH - 1)}…` : flat;
}

/** Whether staff with these permissions may see a request in this category. */
export function canHandleCategory(
  category: SupportRequestCategory,
  permissions: readonly string[],
): boolean {
  if (!permissions.includes('support.answer')) return false;
  return category !== 'confidential' || permissions.includes('support.confidential');
}

/** Which queue views a request appears in, for the reader. */
export function supportQueueViewsOf(
  request: Pick<
    SupportRequestRow,
    'status' | 'assignee_profile_id' | 'requester_profile_id'
  >,
  readerProfileId: string,
  /** Everyone in the families the reader looks after. */
  familyProfileIds: ReadonlySet<string> = new Set(),
): SupportQueueView[] {
  if (request.status === 'resolved') return ['resolved'];
  const views: SupportQueueView[] = ['open'];
  if (!request.assignee_profile_id) views.push('unassigned');
  if (request.assignee_profile_id === readerProfileId) views.push('mine');
  if (familyProfileIds.has(request.requester_profile_id)) views.push('families');
  if (request.status === 'waiting') views.push('waiting');
  return views;
}

/** Oldest first within urgency, so nothing waits behind newer questions. */
export function compareQueueRows(a: SupportRequestRow, b: SupportRequestRow): number {
  if (a.status === 'resolved' && b.status === 'resolved') {
    return (b.resolved_at ?? '').localeCompare(a.resolved_at ?? '');
  }
  return (
    PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] ||
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    a.created_at.localeCompare(b.created_at)
  );
}

export function parseSupportUpdate(
  body: unknown,
): Omit<SupportRequestUpdatePayload, 'orgId'> {
  const input = (body ?? {}) as Record<string, unknown>;
  const changes: Omit<SupportRequestUpdatePayload, 'orgId'> = {};
  if ('assigneeProfileId' in input) {
    const value = input.assigneeProfileId;
    if (value !== null && (typeof value !== 'string' || !value.trim())) {
      throw new BadRequestException('assigneeProfileId must be a profile id or null');
    }
    changes.assigneeProfileId = value === null ? null : (value as string).trim();
  }
  if ('category' in input) {
    if (!isSupportRequestCategory(input.category)) {
      throw new BadRequestException('Unknown category');
    }
    changes.category = input.category;
  }
  if ('priority' in input) {
    if (!isSupportRequestPriority(input.priority)) {
      throw new BadRequestException('Unknown priority');
    }
    changes.priority = input.priority;
  }
  if ('status' in input) {
    if (input.status !== 'open' && input.status !== 'resolved') {
      throw new BadRequestException('A request can be resolved or opened again');
    }
    changes.status = input.status;
  }
  if (!Object.keys(changes).length) throw new BadRequestException('Nothing to change');
  return changes;
}

export function parseSupportNote(value: unknown): string {
  const body = typeof value === 'string' ? value.trim() : '';
  if (!body || body.length > SUPPORT_NOTE_MAX_LENGTH) {
    throw new BadRequestException(
      `A note needs 1 to ${SUPPORT_NOTE_MAX_LENGTH} characters`,
    );
  }
  return body;
}

/**
 * The support queue (ADR-028 §9). Who can see and act follows `support.answer` when asked,
 * and `support.confidential` for confidential requests; a request someone may not handle
 * is "not found" to them, so its existence doesn't leak.
 */
@Injectable()
export class SupportService {
  private async assertEnabled(distinctId: string) {
    const enabled = await evaluateApiBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableSupportQueue,
      distinctId,
    });
    if (!enabled) throw new ForbiddenException('The support queue is not available yet.');
  }

  private async staffContext(authUserId: string, orgId: string): Promise<StaffContext> {
    if (!orgId) throw new BadRequestException('orgId is required');
    await this.assertEnabled(authUserId);
    // From the role, or a team: each request is then checked (ADR-037 step 3).
    const access = await loadOrgAccess(authUserId, orgId);
    assertMayHoldSomewhere(access, 'support.answer');
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('id')
      .eq('org_id', orgId)
      .eq('account_id', access.accountId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!data) throw new ForbiddenException('No profile in this organization');
    return {
      authUserId,
      access,
      profileId: data.id,
      confidential: access.permissions.includes('support.confidential'),
    };
  }

  private async loadRequest(
    supabase: SupabaseServiceClient,
    orgId: string,
    requestId: string,
  ): Promise<SupportRequestRow | null> {
    const { data, error } = await supabase
      .from('support_requests')
      .select(REQUEST_COLUMNS)
      .eq('org_id', orgId)
      .eq('id', requestId)
      .maybeSingle<SupportRequestRow>();
    if (error) throw new InternalServerErrorException(error.message);
    return data;
  }

  private async requireHandled(
    supabase: SupabaseServiceClient,
    context: StaffContext,
    orgId: string,
    requestId: string,
  ): Promise<SupportRequestRow> {
    const row = await this.loadRequest(supabase, orgId, requestId);
    if (!row || !(await mayAnswerSupportRequest(context.authUserId, orgId, row.id))) {
      throw new NotFoundException('Support request not found');
    }
    return row;
  }

  private async people(
    supabase: SupabaseServiceClient,
    ids: Iterable<string | null | undefined>,
  ): Promise<Map<string, PersonRow>> {
    const unique = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
    if (!unique.length) return new Map();
    const rows = rowsOf(
      await supabase
        .from('profiles')
        .select('id, display_name, first_name, last_name, avatar_url')
        .in('id', unique)
        .returns<PersonRow[]>(),
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** The start of each request's question; a class request uses its channel's name. */
  private async snippets(
    supabase: SupabaseServiceClient,
    rows: SupportRequestRow[],
  ): Promise<Map<string, string | null>> {
    const rootIds = rows.map((row) => row.root_message_id).filter(Boolean) as string[];
    const texts = rootIds.length
      ? rowsOf(
          await supabase
            .from('message_text')
            .select('message_id, payload')
            .in('message_id', rootIds)
            .is('deleted_at', null)
            .returns<
              Array<{ message_id: string; payload: Record<string, unknown> | null }>
            >(),
        )
      : [];
    const byMessage = new Map(
      texts.map((row) => [row.message_id, auditText(row.payload)]),
    );
    const classChannels = rows
      .filter((row) => row.category === 'class_request')
      .map((row) => row.channel_id);
    const topics = classChannels.length
      ? rowsOf(
          await supabase
            .from('channels')
            .select('id, topic')
            .in('id', classChannels)
            .returns<Array<{ id: string; topic: string | null }>>(),
        )
      : [];
    const byChannel = new Map(topics.map((row) => [row.id, row.topic]));
    return new Map(
      rows.map((row) => [
        row.id,
        snippetOf(
          (row.root_message_id ? byMessage.get(row.root_message_id) : null) ??
            byChannel.get(row.channel_id) ??
            null,
        ),
      ]),
    );
  }

  /** The thread a request lives in: its own question, or the one it continues. */
  private async threadRoots(
    supabase: SupabaseServiceClient,
    rows: SupportRequestRow[],
  ): Promise<Map<string, string | null>> {
    const ids = rows.map((row) => row.root_message_id).filter(Boolean) as string[];
    const parents = ids.length
      ? rowsOf(
          await supabase
            .from('messages')
            .select('id, thread_parent_id')
            .in('id', ids)
            .returns<Array<{ id: string; thread_parent_id: string | null }>>(),
        )
      : [];
    const parentOf = new Map(parents.map((row) => [row.id, row.thread_parent_id]));
    const result = new Map<string, string | null>();
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const row of rows) {
      if (row.category === 'class_request') {
        result.set(row.id, null);
        continue;
      }
      let root = row.root_message_id;
      if (root) {
        result.set(row.id, parentOf.get(root) ?? root);
        continue;
      }
      // Reopened with "Still need help": it lives in the thread it continues.
      let previous = row.continued_from_request_id
        ? byId.get(row.continued_from_request_id)
        : undefined;
      while (
        previous &&
        !previous.root_message_id &&
        previous.continued_from_request_id
      ) {
        previous = byId.get(previous.continued_from_request_id);
      }
      root = previous?.root_message_id ?? null;
      result.set(row.id, root ? (parentOf.get(root) ?? root) : null);
    }
    return result;
  }

  /** The threads table's id for each thread root, for links that open the thread. */
  private async threadIds(
    supabase: SupabaseServiceClient,
    roots: Iterable<string | null>,
  ): Promise<Map<string, string>> {
    const ids = [...new Set([...roots].filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map();
    const rows = rowsOf(
      await supabase
        .from('threads')
        .select('id, parent_message_id')
        .in('parent_message_id', ids)
        .is('deleted_at', null)
        .returns<Array<{ id: string; parent_message_id: string }>>(),
    );
    return new Map(rows.map((row) => [row.parent_message_id, row.id]));
  }

  private async toVMs(
    supabase: SupabaseServiceClient,
    rows: SupportRequestRow[],
    readerProfileId: string,
  ): Promise<SupportRequestVM[]> {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const [people, snippets, follows, ancestors] = await Promise.all([
      this.people(
        supabase,
        rows.flatMap((row) => [row.requester_profile_id, row.assignee_profile_id]),
      ),
      this.snippets(supabase, rows),
      supabase
        .from('support_request_followers')
        .select('request_id')
        .eq('profile_id', readerProfileId)
        .in('request_id', ids)
        .returns<Array<{ request_id: string }>>(),
      this.ancestorsOf(supabase, rows),
    ]);
    const threadRoots = await this.threadRoots(supabase, [...rows, ...ancestors]);
    const threads = await this.threadIds(supabase, threadRoots.values());
    const following = new Set(rowsOf(follows).map((row) => row.request_id));
    return rows.map((row) => ({
      id: row.id,
      channelId: row.channel_id,
      threadRootMessageId: threadRoots.get(row.id) ?? null,
      threadId: threads.get(threadRoots.get(row.id) ?? '') ?? null,
      status: row.status,
      category: row.category,
      priority: row.priority,
      requester: personOf(people.get(row.requester_profile_id), row.requester_profile_id),
      assignee: row.assignee_profile_id
        ? personOf(people.get(row.assignee_profile_id), row.assignee_profile_id)
        : null,
      snippet: snippets.get(row.id) ?? null,
      createdAt: row.created_at,
      firstResponseAt: row.first_response_at,
      lastRequesterMessageAt: row.last_requester_message_at,
      lastStaffMessageAt: row.last_staff_message_at,
      resolvedAt: row.resolved_at,
      continuedFromRequestId: row.continued_from_request_id,
      following: following.has(row.id),
    }));
  }

  /** The requests that continued ones came from, to find the thread they live in. */
  private async ancestorsOf(
    supabase: SupabaseServiceClient,
    rows: SupportRequestRow[],
  ): Promise<SupportRequestRow[]> {
    const known = new Set(rows.map((row) => row.id));
    const found: SupportRequestRow[] = [];
    let pending = rows
      .filter((row) => !row.root_message_id && row.continued_from_request_id)
      .map((row) => row.continued_from_request_id as string);
    for (let depth = 0; pending.length && depth < 10; depth += 1) {
      const next = rowsOf(
        await supabase
          .from('support_requests')
          .select(REQUEST_COLUMNS)
          .in(
            'id',
            pending.filter((id) => !known.has(id)),
          )
          .returns<SupportRequestRow[]>(),
      );
      next.forEach((row) => known.add(row.id));
      found.push(...next);
      pending = next
        .filter((row) => !row.root_message_id && row.continued_from_request_id)
        .map((row) => row.continued_from_request_id as string);
    }
    return found;
  }

  /** Everyone in one family. Who is in it is shown only to people who can see users. */
  private async familyProfileIds(
    supabase: SupabaseServiceClient,
    context: StaffContext,
    orgId: string,
    familyId: unknown,
  ): Promise<string[]> {
    if (typeof familyId !== 'string' || !UUID.test(familyId)) {
      throw new BadRequestException('familyId must be an id');
    }
    if (
      !(await holdsPermissionOn(context.authUserId, context.access, 'users.view', {
        familyId,
      }))
    ) {
      throw new ForbiddenException('You can’t see this family');
    }
    const links = rowsOf(
      await supabase
        .from('family_links')
        .select('guardian_account_id, child_account_id')
        .eq('org_id', orgId)
        .eq('family_id', familyId)
        .is('deleted_at', null)
        .returns<Array<{ guardian_account_id: string; child_account_id: string }>>(),
    );
    const accountIds = [
      ...new Set(links.flatMap((l) => [l.guardian_account_id, l.child_account_id])),
    ];
    if (!accountIds.length) return [];
    return rowsOf(
      await supabase
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .in('account_id', accountIds)
        .returns<Array<{ id: string }>>(),
    ).map((row) => row.id);
  }

  /**
   * Everyone in the families the reader is assigned to (ADR-029). Nobody without
   * `users.view`, which is what shows someone's families everywhere else.
   */
  private async assignedFamilyProfileIds(
    supabase: SupabaseServiceClient,
    context: StaffContext,
    authUserId: string,
    orgId: string,
  ): Promise<Set<string>> {
    if (
      !context.access.permissions.includes('users.view') &&
      !context.access.teamPermissions?.includes('users.view')
    )
      return new Set();
    if (!(await isDedicatedStaffEnabled(authUserId))) return new Set();
    const { data, error } = await supabase.rpc('assigned_family_profile_ids', {
      _org_id: orgId,
      _account_id: context.access.accountId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    return new Set((data as string[] | null) ?? []);
  }

  async queue(
    authUserId: string,
    orgId: string,
    viewInput: unknown,
    familyId?: unknown,
  ): Promise<SupportQueueResponse> {
    const view: SupportQueueView = isSupportQueueView(viewInput)
      ? viewInput
      : 'unassigned';
    const context = await this.staffContext(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const family = familyId
      ? await this.familyProfileIds(supabase, context, orgId, familyId)
      : null;
    let active = supabase
      .from('support_requests')
      .select(REQUEST_COLUMNS)
      .eq('org_id', orgId)
      .neq('status', 'resolved')
      .order('created_at', { ascending: true })
      .limit(ACTIVE_LIMIT);
    let resolved = supabase
      .from('support_requests')
      .select(REQUEST_COLUMNS)
      .eq('org_id', orgId)
      .eq('status', 'resolved')
      .order('resolved_at', { ascending: false })
      .limit(RESOLVED_LIMIT);
    if (!context.confidential) {
      active = active.neq('category', 'confidential');
      resolved = resolved.neq('category', 'confidential');
    }
    if (family) {
      active = active.in('requester_profile_id', family);
      resolved = resolved.in('requester_profile_id', family);
    }
    const [activeRows, resolvedRows, assignedFamilies] = await Promise.all([
      active.returns<SupportRequestRow[]>(),
      resolved.returns<SupportRequestRow[]>(),
      this.assignedFamilyProfileIds(supabase, context, authUserId, orgId),
    ]);
    const fetched = [...rowsOf(activeRows), ...rowsOf(resolvedRows)];
    // Only the requests this person may answer: by role, routing or the requester's team,
    // and a kept-to-team category only for its team (ADR-037).
    const open = await supportRequestsOpenTo(
      authUserId,
      orgId,
      fetched.map((row) => row.id),
    );
    const rows = fetched.filter((row) => open.has(row.id));
    const counts = Object.fromEntries(
      SUPPORT_QUEUE_VIEWS.map((key) => [key, 0]),
    ) as Record<SupportQueueView, number>;
    const shown: SupportRequestRow[] = [];
    for (const row of rows) {
      const views = supportQueueViewsOf(row, context.profileId, assignedFamilies);
      views.forEach((key) => {
        counts[key] += 1;
      });
      if (views.includes(view)) shown.push(row);
    }
    shown.sort(compareQueueRows);
    return {
      requests: await this.toVMs(supabase, shown, context.profileId),
      counts,
      hasFamilies: assignedFamilies.size > 0,
    };
  }

  async detail(
    authUserId: string,
    orgId: string,
    requestId: string,
  ): Promise<SupportRequestDetailVM> {
    const context = await this.staffContext(authUserId, orgId);
    return this.detailFor(context, orgId, requestId);
  }

  private async detailFor(
    context: StaffContext,
    orgId: string,
    requestId: string,
    /** Right after this person changed it: shown once even if it is now kept from them. */
    justChanged = false,
  ): Promise<SupportRequestDetailVM> {
    const supabase = createSupabaseServiceClient();
    const row = justChanged
      ? await this.loadRequest(supabase, orgId, requestId)
      : await this.requireHandled(supabase, context, orgId, requestId);
    if (!row) throw new NotFoundException('Support request not found');
    const [[vm], events, notes, followers] = await Promise.all([
      this.toVMs(supabase, [row], context.profileId),
      supabase
        .from('support_request_events')
        .select('id, kind, actor_profile_id, from_value, to_value, created_at')
        .eq('request_id', row.id)
        .order('created_at', { ascending: true })
        .returns<
          Array<{
            id: string;
            kind: SupportRequestEventKind;
            actor_profile_id: string | null;
            from_value: string | null;
            to_value: string | null;
            created_at: string;
          }>
        >(),
      supabase
        .from('support_request_notes')
        .select('id, author_profile_id, body, created_at')
        .eq('request_id', row.id)
        .order('created_at', { ascending: true })
        .returns<
          Array<{
            id: string;
            author_profile_id: string | null;
            body: string;
            created_at: string;
          }>
        >(),
      supabase
        .from('support_request_followers')
        .select('profile_id')
        .eq('request_id', row.id)
        .returns<Array<{ profile_id: string }>>(),
    ]);
    const eventRows = rowsOf(events);
    const noteRows = rowsOf(notes);
    const followerRows = rowsOf(followers);
    // Assignment events name people by id; show them by name.
    const people = await this.people(supabase, [
      ...eventRows.map((event) => event.actor_profile_id),
      ...eventRows
        .filter((event) => event.kind === 'assigned')
        .flatMap((event) => [event.from_value, event.to_value]),
      ...noteRows.map((note) => note.author_profile_id),
      ...followerRows.map((follower) => follower.profile_id),
    ]);
    const nameOf = (id: string | null) =>
      id ? personOf(people.get(id), id).displayName : null;
    return {
      ...vm!,
      events: eventRows.map((event) => ({
        id: event.id,
        kind: event.kind,
        actor: event.actor_profile_id
          ? personOf(people.get(event.actor_profile_id), event.actor_profile_id)
          : null,
        fromValue:
          event.kind === 'assigned' ? nameOf(event.from_value) : event.from_value,
        toValue: event.kind === 'assigned' ? nameOf(event.to_value) : event.to_value,
        createdAt: event.created_at,
      })),
      notes: noteRows.map((note) => ({
        id: note.id,
        author: note.author_profile_id
          ? personOf(people.get(note.author_profile_id), note.author_profile_id)
          : null,
        body: note.body,
        createdAt: note.created_at,
      })),
      followers: followerRows.map((follower) =>
        personOf(people.get(follower.profile_id), follower.profile_id),
      ),
    };
  }

  /** Whether whoever holds a profile may answer this request (role, routing or team). */
  private async profileMayAnswer(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileId: string,
    requestId: string,
  ): Promise<boolean> {
    const { data, error } = await supabase
      .from('profiles')
      .select(
        'account:accounts!profiles_account_id_fkey!inner(auth_user_id, status, deleted_at)',
      )
      .eq('org_id', orgId)
      .eq('id', profileId)
      .is('deleted_at', null)
      .maybeSingle<{
        account: {
          auth_user_id: string | null;
          status: string;
          deleted_at: string | null;
        };
      }>();
    if (error) throw new InternalServerErrorException(error.message);
    const account = data?.account;
    if (!account?.auth_user_id || account.status !== 'active' || account.deleted_at)
      return false;
    return mayAnswerSupportRequest(account.auth_user_id, orgId, requestId);
  }

  /** The permissions of whoever holds a profile, or null when it isn't an active member. */
  private async permissionsOfProfile(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileId: string,
  ): Promise<readonly string[] | null> {
    const { data, error } = await supabase
      .from('profiles')
      .select(
        'account_id, account:accounts!profiles_account_id_fkey!inner(id, status, deleted_at)',
      )
      .eq('org_id', orgId)
      .eq('id', profileId)
      .is('deleted_at', null)
      .maybeSingle<{
        account_id: string;
        account: { id: string; status: string; deleted_at: string | null };
      }>();
    if (error) throw new InternalServerErrorException(error.message);
    if (!data || data.account.status !== 'active' || data.account.deleted_at) return null;
    const access = await resolveAccountAccess(supabase, orgId, { id: data.account_id });
    return access.permissions;
  }

  /**
   * When a request becomes confidential, an assignee who can't handle those lets it go, so
   * it returns to the confidential queue rather than sitting with someone who can't see it.
   */
  private async keepAssigneeFor(
    supabase: SupabaseServiceClient,
    row: SupportRequestRow,
    category: SupportRequestCategory,
    changes: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (category !== 'confidential' || 'assigneeProfileId' in changes) return changes;
    if (!row.assignee_profile_id) return changes;
    const permissions = await this.permissionsOfProfile(
      supabase,
      row.org_id,
      row.assignee_profile_id,
    );
    return permissions && canHandleCategory(category, permissions)
      ? changes
      : { ...changes, assigneeProfileId: null };
  }

  /**
   * A request moved into a category the organization sends to a team (ADR-036 §9) goes to
   * that team: no owner, the team following, and its owner until now kept as a follower.
   * Not when the same change chose who has it.
   */
  private async routeToCategoryTeam(
    supabase: SupabaseServiceClient,
    row: SupportRequestRow,
    changes: { category?: SupportRequestCategory; assigneeProfileId?: unknown },
    actorProfileId: string,
  ): Promise<void> {
    if (!changes.category || changes.category === row.category) return;
    if ('assigneeProfileId' in changes) return;
    const routed = await supabase.rpc('route_support_request_to_team', {
      p_request_id: row.id,
    });
    if (routed.error) throw new InternalServerErrorException(routed.error.message);
    const added =
      (routed.data as Array<{ profile_id: string; team_name: string }> | null) ?? [];
    if (!added.length) return;
    // The move is saved; a notice that fails is logged, never undone.
    try {
      const requester = await supabase
        .from('profiles')
        .select('display_name, first_name, last_name')
        .eq('id', row.requester_profile_id)
        .maybeSingle<{
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>();
      await publishSupportRoutedNotices({
        supabase,
        orgId: row.org_id,
        requestId: row.id,
        category: changes.category,
        teamName: added[0]!.team_name,
        requesterName: requester.data ? participantDisplayName(requester.data) : null,
        recipientIds: added.map((follower) => follower.profile_id),
        actorProfileId,
      });
    } catch (error) {
      new Logger('SupportService').warn(
        `Could not tell the team about support request ${row.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  async update(
    authUserId: string,
    orgId: string,
    requestId: string,
    body: unknown,
  ): Promise<SupportRequestDetailVM> {
    const changes = parseSupportUpdate(body);
    const context = await this.staffContext(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const row = await this.requireHandled(supabase, context, orgId, requestId);
    const category = changes.category ?? row.category;
    if (
      changes.category &&
      changes.category !== row.category &&
      (changes.category === 'confidential' || row.category === 'confidential') &&
      !context.confidential
    ) {
      throw new ForbiddenException(
        'Only people who handle confidential requests can move one in or out of Confidential',
      );
    }
    if (changes.category === 'class_request' && row.category !== 'class_request') {
      throw new BadRequestException('Class requests come from the dashboard');
    }
    if (changes.assigneeProfileId) {
      // The person it goes to must be able to answer it: by role, or, while it stays in
      // its category, through a team (ADR-037).
      const mayAnswer =
        category === row.category
          ? await this.profileMayAnswer(
              supabase,
              orgId,
              changes.assigneeProfileId,
              row.id,
            )
          : canHandleCategory(
              category,
              (await this.permissionsOfProfile(
                supabase,
                orgId,
                changes.assigneeProfileId,
              )) ?? [],
            );
      if (!mayAnswer) {
        throw new BadRequestException(
          category === 'confidential'
            ? 'Assign a confidential request to someone who handles confidential requests'
            : 'Assign it to someone who answers support questions',
        );
      }
    }
    const { error } = await supabase.rpc('update_support_request', {
      p_request_id: row.id,
      p_actor_profile_id: context.profileId,
      p_changes: await this.keepAssigneeFor(supabase, row, category, changes),
    });
    if (error) throw new InternalServerErrorException(error.message);
    await this.routeToCategoryTeam(supabase, row, changes, context.profileId);
    return this.detailFor(context, orgId, row.id, true);
  }

  async addNote(
    authUserId: string,
    orgId: string,
    requestId: string,
    bodyInput: unknown,
  ): Promise<SupportRequestDetailVM> {
    const body = parseSupportNote(bodyInput);
    const context = await this.staffContext(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const row = await this.requireHandled(supabase, context, orgId, requestId);
    const { error } = await supabase.rpc('add_support_request_note', {
      p_request_id: row.id,
      p_author_profile_id: context.profileId,
      p_body: body,
    });
    if (error) throw new InternalServerErrorException(error.message);
    return this.detailFor(context, orgId, row.id);
  }

  async follow(
    authUserId: string,
    orgId: string,
    requestId: string,
    following: unknown,
  ): Promise<SupportRequestDetailVM> {
    if (typeof following !== 'boolean') {
      throw new BadRequestException('following must be true or false');
    }
    const context = await this.staffContext(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const row = await this.requireHandled(supabase, context, orgId, requestId);
    const result = following
      ? await supabase
          .from('support_request_followers')
          .upsert(
            { request_id: row.id, profile_id: context.profileId, org_id: orgId },
            { onConflict: 'request_id,profile_id', ignoreDuplicates: true },
          )
      : await supabase
          .from('support_request_followers')
          .delete()
          .eq('request_id', row.id)
          .eq('profile_id', context.profileId);
    if (result.error) throw new InternalServerErrorException(result.error.message);
    return this.detailFor(context, orgId, row.id);
  }

  /** People a request can be assigned to: active members who answer support. */
  /**
   * Who can be given a request. With `requestId`, exactly those who may answer it: the role,
   * or a team it is routed to or that looks after the requester, and only the team when it
   * is kept to its team (ADR-037), so the picker offers nobody `update` would refuse.
   * Without one, everyone who answers support from their role or a team.
   */
  async staff(
    authUserId: string,
    orgId: string,
    requestId?: string,
  ): Promise<SupportStaffVM[]> {
    await this.staffContext(authUserId, orgId);
    if (requestId !== undefined) {
      if (!UUID.test(requestId)) throw new BadRequestException('Invalid request id');
      if (!(await mayAnswerSupportRequest(authUserId, orgId, requestId)))
        throw new NotFoundException('Support request not found');
    }
    const supabase = createSupabaseServiceClient();
    const roleRows = rowsOf(
      await supabase
        .from('user_roles')
        .select('account_id')
        .eq('org_id', orgId)
        .in('role_key', ['owner', 'admin', 'staff'])
        .is('deleted_at', null)
        .returns<Array<{ account_id: string }>>(),
    );
    const accountIds = [...new Set(roleRows.map((row) => row.account_id))];
    if (!accountIds.length) return [];
    const profiles = rowsOf(
      await supabase
        .from('profiles')
        .select(
          'id, account_id, display_name, first_name, last_name, avatar_url, account:accounts!profiles_account_id_fkey!inner(auth_user_id, status, deleted_at)',
        )
        .eq('org_id', orgId)
        .in('account_id', accountIds)
        .is('deleted_at', null)
        .returns<
          Array<
            PersonRow & {
              account_id: string;
              account: {
                auth_user_id: string | null;
                status: string;
                deleted_at: string | null;
              };
            }
          >
        >(),
    ).filter((row) => row.account.status === 'active' && !row.account.deleted_at);
    const byAccount = new Map<string, (typeof profiles)[number]>();
    for (const profile of profiles) {
      if (!byAccount.has(profile.account_id)) byAccount.set(profile.account_id, profile);
    }
    const staff = await Promise.all(
      [...byAccount.values()].map(async (profile) => {
        const access = await resolveAccountAccess(supabase, orgId, {
          id: profile.account_id,
        });
        const memberAuthId = profile.account.auth_user_id;
        const answers = requestId
          ? Boolean(memberAuthId) &&
            (await mayAnswerSupportRequest(memberAuthId!, orgId, requestId))
          : access.permissions.includes('support.answer') ||
            (Boolean(memberAuthId) &&
              Boolean(
                (await loadOrgAccess(memberAuthId!, orgId)).teamPermissions?.includes(
                  'support.answer',
                ),
              ));
        if (!answers) return null;
        return {
          ...personOf(profile, profile.id),
          confidential: access.permissions.includes('support.confidential'),
        } satisfies SupportStaffVM;
      }),
    );
    return staff
      .filter((person): person is SupportStaffVM => person !== null)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  // ─── The requester ───

  private async requesterContext(
    authUserId: string,
    input: { orgId: string; profileId: string },
  ) {
    if (!input.orgId || !input.profileId) {
      throw new BadRequestException('orgId and profileId are required');
    }
    await this.assertEnabled(input.profileId);
    const supabase = createSupabaseServiceClient();
    const acting = await resolveActingProfile({ supabase, authUserId, ...input });
    return { supabase, profileId: acting.profile.id, kind: acting.profile.kind };
  }

  private async requireOwn(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileId: string,
    requestId: string,
  ): Promise<SupportRequestRow> {
    const row = await this.loadRequest(supabase, orgId, requestId);
    if (!row || row.requester_profile_id !== profileId) {
      throw new NotFoundException('Support request not found');
    }
    return row;
  }

  async myRequests(
    authUserId: string,
    input: { orgId: string; profileId: string },
  ): Promise<MySupportRequestVM[]> {
    const { supabase, profileId, kind } = await this.requesterContext(authUserId, input);
    const allowed = supportTopicsFor(kind);
    const rows = rowsOf(
      await supabase
        .from('support_requests')
        .select(REQUEST_COLUMNS)
        .eq('org_id', input.orgId)
        .eq('requester_profile_id', profileId)
        .order('created_at', { ascending: false })
        .limit(MY_LIMIT)
        .returns<SupportRequestRow[]>(),
    );
    // A request that was continued shows once, as its newest part.
    const continued = new Set(rows.map((row) => row.continued_from_request_id));
    const latest = rows.filter((row) => !continued.has(row.id));
    const [snippets, ancestors] = await Promise.all([
      this.snippets(supabase, rows),
      this.ancestorsOf(supabase, latest),
    ]);
    const roots = await this.threadRoots(supabase, [...rows, ...ancestors]);
    const threads = await this.threadIds(supabase, roots.values());
    const firstSnippet = (row: SupportRequestRow): string | null => {
      let current: SupportRequestRow | undefined = row;
      while (current) {
        const snippet = snippets.get(current.id);
        if (snippet) return snippet;
        current = rows.find(
          (candidate) => candidate.id === current?.continued_from_request_id,
        );
      }
      return null;
    };
    return latest.map((row) => ({
      id: row.id,
      channelId: row.channel_id,
      threadRootMessageId: roots.get(row.id) ?? null,
      threadId: threads.get(roots.get(row.id) ?? '') ?? null,
      status: row.status,
      category: row.category,
      snippet: firstSnippet(row),
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      topics: allowed.includes(row.category) ? allowed : [row.category, ...allowed],
    }));
  }

  /** "Still need help". */
  async reopenMine(
    authUserId: string,
    input: { orgId: string; profileId: string; requestId: string },
  ): Promise<MySupportRequestVM[]> {
    const { supabase, profileId } = await this.requesterContext(authUserId, input);
    const row = await this.requireOwn(supabase, input.orgId, profileId, input.requestId);
    const { error } = await supabase.rpc('reopen_support_request', {
      p_request_id: row.id,
      p_actor_profile_id: profileId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    return this.myRequests(authUserId, input);
  }

  /** The requester says what it's about; confidential hides it from all but trusted staff. */
  async categorizeMine(
    authUserId: string,
    input: { orgId: string; profileId: string; requestId: string; category: unknown },
  ): Promise<MySupportRequestVM[]> {
    const category = input.category;
    const { supabase, profileId, kind } = await this.requesterContext(authUserId, input);
    // Only the topics this requester is offered: Tutor pay is for tutors (ADR-036 §9).
    if (
      !isSupportRequestCategory(category) ||
      !supportTopicsFor(kind).includes(category)
    ) {
      throw new BadRequestException('Choose one of the listed topics');
    }
    const row = await this.requireOwn(supabase, input.orgId, profileId, input.requestId);
    if (row.category === 'class_request') {
      throw new BadRequestException('A class request keeps its topic');
    }
    const { error } = await supabase.rpc('update_support_request', {
      p_request_id: row.id,
      p_actor_profile_id: profileId,
      p_changes: await this.keepAssigneeFor(supabase, row, category, { category }),
    });
    if (error) throw new InternalServerErrorException(error.message);
    await this.routeToCategoryTeam(supabase, row, { category }, profileId);
    return this.myRequests(authUserId, input);
  }
}
