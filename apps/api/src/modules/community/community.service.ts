import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  HELD_POST_RESPONSE_MAX_LENGTH,
  PUBLICATION_BODY_MAX,
  PUBLICATION_MAX_ITEMS,
  PUBLICATION_TITLE_MAX,
  PUBLICATION_TITLE_MIN,
  contentHoldReasons,
  type CommunityMeasuresVM,
  type CommunityOverviewResponse,
  type CommunityPageVM,
  type HeldPostDecision,
  type HeldPostVM,
  type MyCommunityResponse,
  type OrgAccessVM,
  type PostHoldReason,
  type PublicationConsent,
  type PublicationDraftVM,
  type PublicationVM,
} from '@iconicedu/shared-types';
import { resolveActingProfile } from '@iconicedu/api/lib/actor/resolve-acting-profile';
import { loadAccountRoles, loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { publishCommunityNotice } from '@iconicedu/api/lib/community/community-notices';
import {} from '@iconicedu/api/lib/community/community-posts';
import {
  copyMessages,
  type EvidenceSource,
} from '@iconicedu/api/lib/messages/message-evidence';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { listPermissionHolders } from '@iconicedu/api/lib/org/permission-holders';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { addOnEnabled, requireAddOn } from '@iconicedu/api/lib/org/add-ons';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';

const QUEUE_LIMIT = 200;
const PUBLICATION_LIMIT = 100;
const SNIPPET_LENGTH = 160;
/** The pilot is judged over eight weeks (plan, Phase 6). */
const MEASURE_DAYS = 56;

type Name = {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};
type HeldRow = {
  id: string;
  channel_id: string;
  author_profile_id: string;
  thread_parent_id: string | null;
  content: string;
  reasons: PostHoldReason[];
  created_at: string;
  channel: { topic: string };
  author: Name & { kind: string };
};
const HELD_COLUMNS =
  'id, channel_id, author_profile_id, thread_parent_id, content, reasons, created_at, channel:channels!inner(topic), author:profiles!held_posts_author_profile_id_fkey!inner(display_name, first_name, last_name, kind)';

type ItemRow = {
  publication_id: string;
  position: number;
  author_profile_id: string | null;
  author_name: string;
  body: string | null;
  consent: PublicationConsent;
};
const ITEM_COLUMNS =
  'publication_id, position, author_profile_id, author_name, body, consent';

type Me = { accountId: string; profileId: string };
type Moderator = { access: OrgAccessVM; profileId: string };

function rowsOf<T>(result: { data: T[] | null; error: { message: string } | null }): T[] {
  if (result.error) throw new InternalServerErrorException(result.error.message);
  return result.data ?? [];
}

/** An error the database functions raise in words meant for the person acting. */
function raise(error: { code?: string; message: string }): never {
  if (error.code === 'P0001') throw new ConflictException(error.message);
  if (error.code === 'P0002') throw new NotFoundException(error.message);
  throw new InternalServerErrorException(error.message);
}

const shorten = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_LENGTH ? `${flat.slice(0, SNIPPET_LENGTH - 1)}…` : flat;
};

const firstNameOf = (name: Name) =>
  name.first_name?.trim() || participantDisplayName(name).split(' ')[0] || 'Member';

export function slugFor(title: string): string {
  const words = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${words || 'answer'}-${randomBytes(4).toString('hex')}`;
}

/** Full names of people in the thread become first names; longest first, so "Ann Lee-Roy" isn't cut at "Ann Lee". */
export function withFirstNames(text: string, people: Name[]): string {
  return people
    .map((person) => ({
      full: participantDisplayName(person),
      first: firstNameOf(person),
    }))
    .filter(({ full, first }) => full.includes(' ') && full !== first)
    .sort((a, b) => b.full.length - a.full.length)
    .reduce(
      (result, { full, first }) =>
        result.split(`@${full}`).join(first).split(full).join(first),
      text,
    );
}

export function parseDecision(body: unknown): HeldPostDecision {
  const { decision, response } = (body ?? {}) as {
    decision?: unknown;
    response?: unknown;
  };
  if (decision === 'approve') return { decision };
  if (decision !== 'return') throw new BadRequestException('Choose approve or send back');
  const words = typeof response === 'string' ? response.trim() : '';
  if (!words || words.length > HELD_POST_RESPONSE_MAX_LENGTH) {
    throw new BadRequestException(
      `Tell the author why, in up to ${HELD_POST_RESPONSE_MAX_LENGTH} characters`,
    );
  }
  return { decision, response: words };
}

export function parsePublication(body: unknown) {
  const { rootMessageId, title, items } = (body ?? {}) as Record<string, unknown>;
  if (typeof rootMessageId !== 'string' || !Array.isArray(items)) {
    throw new BadRequestException('rootMessageId and items are required');
  }
  const name = typeof title === 'string' ? title.trim() : '';
  if (name.length < PUBLICATION_TITLE_MIN || name.length > PUBLICATION_TITLE_MAX) {
    throw new BadRequestException(
      `Give the page a title of ${PUBLICATION_TITLE_MIN} to ${PUBLICATION_TITLE_MAX} characters`,
    );
  }
  if (items.length < 2 || items.length > PUBLICATION_MAX_ITEMS) {
    throw new BadRequestException(
      `Choose the question and up to ${PUBLICATION_MAX_ITEMS - 1} replies`,
    );
  }
  const parsed = items.map((item) => {
    const { messageId, body: words } = (item ?? {}) as Record<string, unknown>;
    const text = typeof words === 'string' ? words.trim() : '';
    if (typeof messageId !== 'string') throw new BadRequestException('Invalid message');
    if (!text || text.length > PUBLICATION_BODY_MAX) {
      throw new BadRequestException(
        `Each part needs up to ${PUBLICATION_BODY_MAX} characters`,
      );
    }
    return { messageId, body: text };
  });
  if (
    parsed.some((item) => contentHoldReasons(item.body).length) ||
    contentHoldReasons(name).length
  ) {
    throw new BadRequestException('Take out links and contact details before publishing');
  }
  return { rootMessageId, title: name, items: parsed };
}

/**
 * Community channels (ADR-028 §10). Posting itself is in MessagesService; this is what
 * surrounds it: waiting posts, pages for signed-out visitors, and who someone blocked.
 */
@Injectable()
export class CommunityService {
  // ─── The person's own side ───

  /** Only as themselves: nobody takes part in a community for a child. */
  private async me(authUserId: string, orgId: unknown, profileId: unknown): Promise<Me> {
    if (typeof orgId !== 'string' || typeof profileId !== 'string') {
      throw new BadRequestException('orgId and profileId are required');
    }
    const supabase = createSupabaseServiceClient();
    const actor = await resolveActingProfile({ supabase, authUserId, orgId, profileId });
    if (actor.profile.account_id !== actor.accountId || actor.profile.kind === 'child') {
      throw new ForbiddenException('The community is for adults, as themselves.');
    }
    return { accountId: actor.accountId, profileId };
  }

  async mine(
    authUserId: string,
    orgId: string,
    profileId: string,
  ): Promise<MyCommunityResponse> {
    const me = await this.me(authUserId, orgId, profileId);
    const supabase = createSupabaseServiceClient();
    const [agreed, held, items, blocks] = await Promise.all([
      supabase.rpc('has_agreed_to_community_rules', {
        _org_id: orgId,
        _account_id: me.accountId,
      }),
      this.heldRows(supabase, orgId, profileId),
      supabase
        .from('community_publication_items')
        .select(ITEM_COLUMNS)
        .eq('author_profile_id', profileId)
        .in('consent', ['pending', 'agreed'])
        .order('position', { ascending: true })
        .returns<ItemRow[]>()
        .then(rowsOf),
      supabase
        .from('member_blocks')
        .select('blocked_account_id, created_at')
        .eq('org_id', orgId)
        .eq('blocker_account_id', me.accountId)
        .order('created_at', { ascending: false })
        .returns<Array<{ blocked_account_id: string; created_at: string }>>()
        .then(rowsOf),
    ]);
    if (agreed.error) throw new InternalServerErrorException(agreed.error.message);
    const publications = await this.publicationRows(supabase, orgId, [
      ...new Set(items.map((item) => item.publication_id)),
    ]);
    const live = await this.liveSlugs(supabase, orgId);
    const blockedPeople = blocks.length
      ? rowsOf(
          await supabase
            .from('profiles')
            .select('id, account_id, display_name, first_name, last_name')
            .eq('org_id', orgId)
            .in(
              'account_id',
              blocks.map((row) => row.blocked_account_id),
            )
            .order('created_at', { ascending: true })
            .returns<Array<Name & { id: string; account_id: string }>>(),
        )
      : [];
    return {
      hasAgreed: agreed.data === true,
      heldPosts: held.map((row) => ({
        id: row.id,
        channelId: row.channel_id,
        channelTopic: row.channel.topic,
        content: row.content,
        createdAt: row.created_at,
      })),
      publicationRequests: publications
        .filter((row) => row.status === 'published')
        .map((row) => {
          const mine = items.filter((item) => item.publication_id === row.id);
          return {
            publicationId: row.id,
            title: row.title,
            slug: row.slug,
            isLive: live.has(row.slug),
            consent: mine.some((item) => item.consent === 'pending')
              ? 'pending'
              : 'agreed',
            bodies: mine.flatMap((item) => item.body ?? []),
            authorName: mine[0]?.author_name ?? '',
          };
        }),
      blocked: blocks.flatMap((block) => {
        const person = blockedPeople.find(
          (row) => row.account_id === block.blocked_account_id,
        );
        return person
          ? [
              {
                profileId: person.id,
                displayName: participantDisplayName(person),
                blockedAt: block.created_at,
              },
            ]
          : [];
      }),
    };
  }

  /** The author takes back a post nobody has decided yet. */
  async withdrawPost(
    authUserId: string,
    id: string,
    body: { orgId?: unknown; profileId?: unknown },
  ): Promise<{ withdrawn: true }> {
    await this.me(authUserId, body?.orgId, body?.profileId);
    const { data, error } = await createSupabaseServiceClient()
      .from('held_posts')
      .update({
        status: 'withdrawn',
        decided_at: new Date().toISOString(),
        decided_by_profile_id: body.profileId as string,
      })
      .eq('id', id)
      .eq('org_id', body.orgId as string)
      .eq('author_profile_id', body.profileId as string)
      .eq('status', 'pending')
      .select('id');
    if (error) throw new InternalServerErrorException(error.message);
    if (!data?.length) {
      throw new ConflictException('A moderator has already decided this post.');
    }
    return { withdrawn: true };
  }

  async answerPublication(
    authUserId: string,
    id: string,
    body: { orgId?: unknown; profileId?: unknown; agree?: unknown },
  ): Promise<MyCommunityResponse> {
    if (typeof body?.agree !== 'boolean') {
      throw new BadRequestException('Choose yes or no');
    }
    await this.me(authUserId, body.orgId, body.profileId);
    const { orgId, profileId } = body as { orgId: string; profileId: string };
    // Saying no has to work even while the feature is switched off (ADR-028 §10);
    // saying yes needs Community channels on (ADR-040 §8).
    if (body.agree) await requireAddOn(orgId, 'community_channels');
    const { data, error } = await createSupabaseServiceClient().rpc(
      'answer_community_publication',
      {
        p_org_id: orgId,
        p_publication_id: id,
        p_profile_id: profileId,
        p_agree: body.agree,
      },
    );
    if (error) raise(error);
    if (data !== true) {
      throw new ConflictException('This page has changed. Refresh to see it now.');
    }
    return this.mine(authUserId, orgId, profileId);
  }

  /**
   * Hides someone's community posts and closes direct messages between the two. Staff
   * can't be blocked, so the academy can always be reached; report them instead.
   */
  async block(
    authUserId: string,
    body: { orgId?: unknown; profileId?: unknown; blockedProfileId?: unknown },
  ): Promise<{ blocked: true }> {
    const me = await this.me(authUserId, body?.orgId, body?.profileId);
    const supabase = createSupabaseServiceClient();
    const orgId = body.orgId as string;
    const target = await this.blockable(supabase, orgId, me, body.blockedProfileId);
    const { error } = await supabase.from('member_blocks').upsert(
      {
        org_id: orgId,
        blocker_account_id: me.accountId,
        blocked_account_id: target,
      },
      {
        onConflict: 'org_id,blocker_account_id,blocked_account_id',
        ignoreDuplicates: true,
      },
    );
    if (error) throw new InternalServerErrorException(error.message);
    return { blocked: true };
  }

  async unblock(
    authUserId: string,
    body: { orgId?: unknown; profileId?: unknown; blockedProfileId?: unknown },
  ): Promise<{ blocked: false }> {
    const me = await this.me(authUserId, body?.orgId, body?.profileId);
    const supabase = createSupabaseServiceClient();
    const target = await this.accountOf(
      supabase,
      body.orgId as string,
      body.blockedProfileId,
    );
    const { error } = await supabase
      .from('member_blocks')
      .delete()
      .eq('org_id', body.orgId as string)
      .eq('blocker_account_id', me.accountId)
      .eq('blocked_account_id', target.account_id);
    if (error) throw new InternalServerErrorException(error.message);
    return { blocked: false };
  }

  private async accountOf(
    supabase: SupabaseServiceClient,
    orgId: string,
    profileId: unknown,
  ) {
    if (typeof profileId !== 'string') {
      throw new BadRequestException('blockedProfileId is required');
    }
    const [person] = rowsOf(
      await supabase
        .from('profiles')
        .select('account_id, kind')
        .eq('org_id', orgId)
        .eq('id', profileId)
        .limit(1)
        .returns<Array<{ account_id: string | null; kind: string }>>(),
    );
    if (!person?.account_id) throw new NotFoundException('Person not found');
    return { account_id: person.account_id, kind: person.kind };
  }

  private async blockable(
    supabase: SupabaseServiceClient,
    orgId: string,
    me: Me,
    profileId: unknown,
  ): Promise<string> {
    const target = await this.accountOf(supabase, orgId, profileId);
    if (target.account_id === me.accountId) {
      throw new BadRequestException('You can’t block yourself.');
    }
    const roles = await loadAccountRoles(supabase, orgId, target.account_id);
    if (
      target.kind === 'staff' ||
      roles.some((role) => role === 'owner' || role === 'admin' || role === 'staff')
    ) {
      throw new ForbiddenException(
        'Academy staff can’t be blocked. Report the message instead.',
      );
    }
    if (target.kind === 'child') {
      throw new ForbiddenException('Students can’t be blocked. Contact the academy.');
    }
    return target.account_id;
  }

  // ─── Moderators ───

  private async moderator(authUserId: string, orgId: unknown): Promise<Moderator> {
    if (typeof orgId !== 'string' || !orgId) {
      throw new BadRequestException('orgId is required');
    }
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('community.moderate')) {
      throw new ForbiddenException('Moderate community permission required');
    }
    const [profile] = rowsOf(
      await createSupabaseServiceClient()
        .from('profiles')
        .select('id')
        .eq('org_id', orgId)
        .eq('account_id', access.accountId)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .returns<Array<{ id: string }>>(),
    );
    if (!profile) throw new ForbiddenException('Profile not found');
    return { access, profileId: profile.id };
  }

  async overview(authUserId: string, orgId: string): Promise<CommunityOverviewResponse> {
    const { access } = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const [held, publications, measures, holders] = await Promise.all([
      this.heldRows(supabase, orgId),
      this.publications(supabase, orgId),
      this.measures(supabase, orgId, access.permissions.includes('support.confidential')),
      listPermissionHolders(supabase, orgId, ['community.moderate']),
    ]);
    const parentIds = [...new Set(held.flatMap((row) => row.thread_parent_id ?? []))];
    const parents = await this.texts(supabase, orgId, parentIds);
    const moderators = holders.length
      ? rowsOf(
          await supabase
            .from('profiles')
            .select('display_name, first_name, last_name')
            .in(
              'id',
              holders.map((holder) => holder.profileId),
            )
            .returns<Name[]>(),
        )
      : [];
    return {
      heldPosts: held.map(
        (row): HeldPostVM => ({
          id: row.id,
          channelId: row.channel_id,
          channelTopic: row.channel.topic,
          authorProfileId: row.author_profile_id,
          authorName: participantDisplayName(row.author),
          authorKind: row.author.kind,
          isReply: row.thread_parent_id !== null,
          replyingTo: row.thread_parent_id
            ? shorten(parents.get(row.thread_parent_id) ?? '') || null
            : null,
          content: row.content,
          reasons: row.reasons,
          createdAt: row.created_at,
        }),
      ),
      publications,
      measures,
      moderators: moderators
        .map(participantDisplayName)
        .sort((a, b) => a.localeCompare(b)),
    };
  }

  async decide(
    authUserId: string,
    orgId: string,
    id: string,
    body: unknown,
  ): Promise<CommunityOverviewResponse> {
    const decision = parseDecision(body);
    const { access, profileId } = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const [post] = rowsOf(
      await supabase
        .from('held_posts')
        .select('channel_id, author_profile_id, channel:channels!inner(topic)')
        .eq('org_id', orgId)
        .eq('id', id)
        .limit(1)
        .returns<
          Array<{
            channel_id: string;
            author_profile_id: string;
            channel: { topic: string };
          }>
        >(),
    );
    if (!post) throw new NotFoundException('Post not found');
    if (decision.decision === 'approve') {
      const { error } = await supabase.rpc('approve_held_post', {
        p_org_id: orgId,
        p_post_id: id,
        p_actor_profile_id: profileId,
      });
      if (error) raise(error);
    } else {
      const { data, error } = await supabase
        .from('held_posts')
        .update({
          status: 'returned',
          response: decision.response,
          decided_by_profile_id: profileId,
          decided_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('org_id', orgId)
        .eq('status', 'pending')
        .select('id');
      if (error) throw new InternalServerErrorException(error.message);
      if (!data?.length) {
        throw new ConflictException('Someone has already decided this post');
      }
      await recordOrgAuditEvent(supabase, {
        orgId,
        actorAccountId: access.accountId,
        action: 'community.post_returned',
        targetType: 'held_post',
        targetId: id,
        details: { channelId: post.channel_id, authorProfileId: post.author_profile_id },
      });
    }
    await publishCommunityNotice(supabase, {
      orgId,
      kind: decision.decision === 'approve' ? 'approved' : 'returned',
      subjectId: id,
      channelId: post.channel_id,
      channelTopic: post.channel.topic,
      recipientIds: [post.author_profile_id],
      response: decision.decision === 'return' ? decision.response : null,
    });
    return this.overview(authUserId, orgId);
  }

  /** A thread ready to be edited into a page, with first names only. */
  async draft(
    authUserId: string,
    orgId: string,
    rootMessageId: string,
  ): Promise<PublicationDraftVM> {
    await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    type Row = EvidenceSource & {
      thread_parent_id: string | null;
      channel: { topic: string; purpose: string };
      author: Name & { kind: string };
    };
    const rows = rowsOf(
      await supabase
        .from('messages')
        .select(
          'id, sender_profile_id, type, created_at, thread_parent_id, channel:channels!inner(topic, purpose), author:profiles!sender_profile_id!inner(display_name, first_name, last_name, kind)',
        )
        .eq('org_id', orgId)
        .or(`id.eq.${rootMessageId},thread_parent_id.eq.${rootMessageId}`)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(PUBLICATION_MAX_ITEMS)
        .returns<Row[]>(),
    );
    const root = rows.find((row) => row.id === rootMessageId);
    if (!root || root.thread_parent_id || root.channel.purpose !== 'community') {
      throw new NotFoundException('Choose a question from a community channel');
    }
    const copies = new Map(
      (await copyMessages(supabase, rows)).map((c) => [c.id, c.text]),
    );
    const people = rows.map((row) => row.author);
    return {
      rootMessageId,
      channelTopic: root.channel.topic,
      items: [root, ...rows.filter((row) => row !== root)].flatMap((row) => {
        const text = copies.get(row.id)?.trim();
        if (!text) return [];
        const body = withFirstNames(text, people).slice(0, PUBLICATION_BODY_MAX);
        return [
          {
            messageId: row.id,
            authorName: firstNameOf(row.author),
            authorKind: row.author.kind,
            body,
            problems: contentHoldReasons(body),
          },
        ];
      }),
    };
  }

  /** Saves the reviewed copy and asks each author. Nothing shows until they agree. */
  async publish(
    authUserId: string,
    body: { orgId?: unknown },
  ): Promise<CommunityOverviewResponse> {
    const { access, profileId } = await this.moderator(authUserId, body?.orgId);
    const orgId = body.orgId as string;
    const { rootMessageId, title, items } = parsePublication(body);
    const supabase = createSupabaseServiceClient();
    const { data: id, error } = await supabase.rpc('create_community_publication', {
      p_org_id: orgId,
      p_actor_profile_id: profileId,
      p_root_message_id: rootMessageId,
      p_slug: slugFor(title),
      p_title: title,
      p_items: items,
    });
    if (error) raise(error);
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: access.accountId,
      action: 'community.published',
      targetType: 'community_publication',
      targetId: String(id),
      details: { title, messages: items.length },
    });
    const [publication] = rowsOf(
      await supabase
        .from('community_publications')
        .select('channel_id, channel:channels!inner(topic)')
        .eq('id', String(id))
        .returns<Array<{ channel_id: string; channel: { topic: string } }>>(),
    );
    const waiting = rowsOf(
      await supabase
        .from('community_publication_items')
        .select(ITEM_COLUMNS)
        .eq('publication_id', String(id))
        .eq('consent', 'pending')
        .returns<ItemRow[]>(),
    );
    await publishCommunityNotice(supabase, {
      orgId,
      kind: 'publish_request',
      subjectId: String(id),
      channelId: publication.channel_id,
      channelTopic: publication.channel.topic,
      recipientIds: waiting.flatMap((item) => item.author_profile_id ?? []),
    });
    return this.overview(authUserId, orgId);
  }

  async unpublish(
    authUserId: string,
    orgId: string,
    id: string,
  ): Promise<CommunityOverviewResponse> {
    const { access } = await this.moderator(authUserId, orgId);
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase.rpc('withdraw_community_publication', {
      p_org_id: orgId,
      p_publication_id: id,
    });
    if (error) raise(error);
    if (data === true) {
      await recordOrgAuditEvent(supabase, {
        orgId,
        actorAccountId: access.accountId,
        action: 'community.unpublished',
        targetType: 'community_publication',
        targetId: id,
      });
    }
    return this.overview(authUserId, orgId);
  }

  // ─── Signed-out visitors ───

  /** Pages of organizations where the feature is on; one, when a slug is given. */
  async pages(slug?: string): Promise<CommunityPageVM[]> {
    const { data, error } = await createSupabaseServiceClient().rpc('community_pages', {
      _slug: slug ?? null,
    });
    if (error) throw new InternalServerErrorException(error.message);
    const rows = (data ?? []) as Array<{
      slug: string;
      title: string;
      org_name: string;
      org_slug: string;
      org_id: string;
      published_at: string;
      items: CommunityPageVM['items'];
    }>;
    // ADR-040 §8: an organization's pages go offline while Community channels is off.
    const supabase = createSupabaseServiceClient();
    const orgsOn = new Set<string>();
    for (const orgId of new Set(rows.map((row) => row.org_id)))
      if (await addOnEnabled(orgId, 'community_channels', supabase)) orgsOn.add(orgId);
    return rows
      .filter((row) => orgsOn.has(row.org_id))
      .map((row) => ({
        slug: row.slug,
        title: row.title,
        orgName: row.org_name,
        orgSlug: row.org_slug,
        publishedAt: row.published_at,
        items: row.items.map(({ authorName, authorKind, body }) => ({
          authorName,
          authorKind,
          body,
        })),
      }));
  }

  async page(slug: string): Promise<CommunityPageVM> {
    const [page] = await this.pages(slug);
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  // ─── Loading ───

  private async heldRows(
    supabase: SupabaseServiceClient,
    orgId: string,
    authorProfileId?: string,
  ): Promise<HeldRow[]> {
    let query = supabase
      .from('held_posts')
      .select(HELD_COLUMNS)
      .eq('org_id', orgId)
      .eq('status', 'pending');
    if (authorProfileId) query = query.eq('author_profile_id', authorProfileId);
    return rowsOf(
      await query
        .order('created_at', { ascending: true })
        .limit(QUEUE_LIMIT)
        .returns<HeldRow[]>(),
    );
  }

  private async texts(
    supabase: SupabaseServiceClient,
    orgId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = rowsOf(
      await supabase
        .from('messages')
        .select('id, sender_profile_id, type, created_at')
        .eq('org_id', orgId)
        .in('id', ids)
        .is('deleted_at', null)
        .returns<EvidenceSource[]>(),
    );
    return new Map((await copyMessages(supabase, rows)).map((c) => [c.id, c.text ?? '']));
  }

  private async publicationRows(
    supabase: SupabaseServiceClient,
    orgId: string,
    ids?: string[],
  ) {
    if (ids && !ids.length) return [];
    let query = supabase
      .from('community_publications')
      .select('id, title, slug, status, created_at, channel:channels!inner(topic)')
      .eq('org_id', orgId);
    if (ids) query = query.in('id', ids);
    return rowsOf(
      await query
        .order('created_at', { ascending: false })
        .limit(PUBLICATION_LIMIT)
        .returns<
          Array<{
            id: string;
            title: string;
            slug: string;
            status: 'published' | 'withdrawn';
            created_at: string;
            channel: { topic: string };
          }>
        >(),
    );
  }

  /** The slugs visitors can open now, by the same rule that serves them. */
  private async liveSlugs(
    supabase: SupabaseServiceClient,
    orgId: string,
  ): Promise<Set<string>> {
    const { data, error } = await supabase.rpc('community_pages', { _slug: null });
    if (error) throw new InternalServerErrorException(error.message);
    return new Set(
      ((data ?? []) as Array<{ slug: string; org_id: string }>)
        .filter((row) => row.org_id === orgId)
        .map((row) => row.slug),
    );
  }

  private async publications(
    supabase: SupabaseServiceClient,
    orgId: string,
  ): Promise<PublicationVM[]> {
    const rows = await this.publicationRows(supabase, orgId);
    if (!rows.length) return [];
    const [items, live] = await Promise.all([
      supabase
        .from('community_publication_items')
        .select(ITEM_COLUMNS)
        .in(
          'publication_id',
          rows.map((row) => row.id),
        )
        .order('position', { ascending: true })
        .returns<ItemRow[]>()
        .then(rowsOf),
      this.liveSlugs(supabase, orgId),
    ]);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      slug: row.slug,
      channelTopic: row.channel.topic,
      createdAt: row.created_at,
      status: row.status,
      isLive: live.has(row.slug),
      items: items
        .filter((item) => item.publication_id === row.id)
        .map((item) => ({
          authorName: item.author_name,
          isQuestion: item.position === 0,
          consent: item.consent,
        })),
    }));
  }

  private async measures(
    supabase: SupabaseServiceClient,
    orgId: string,
    maySeeConfidential: boolean,
  ): Promise<CommunityMeasuresVM[]> {
    const { data, error } = await supabase.rpc('community_measures', {
      _org_id: orgId,
      _since: new Date(Date.now() - MEASURE_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    });
    if (error) throw new InternalServerErrorException(error.message);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      channelId: String(row.channel_id),
      topic: String(row.topic),
      members: Number(row.members),
      questions: Number(row.questions),
      dueQuestions: Number(row.due_questions),
      answeredInADay: Number(row.answered_in_a_day),
      held: Number(row.held),
      waiting: Number(row.waiting),
      medianMinutesToDecide:
        row.median_minutes_to_decide === null
          ? null
          : Number(row.median_minutes_to_decide),
      reports: Number(row.reports),
      // The rest of the team must not learn that a confidential report exists.
      childSafetyReports: maySeeConfidential ? Number(row.child_safety_reports) : null,
    }));
  }
}
