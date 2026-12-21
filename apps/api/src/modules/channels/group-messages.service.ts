import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import {
  platformFeatureFlagKeys,
  type GroupMessageOptionsVM,
  type GroupMessageOriginVM,
  type GroupMessagePersonVM,
  type GroupMessageResultVM,
} from '@iconicedu/shared-types';
import {
  assertConversationAccess,
  resolveConversationAccess,
} from '@iconicedu/api/lib/conversations/conversation-access';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/posthog-openfeature';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import {
  canAccessProfileAsActor,
  ChannelsService,
  assertMayOpenConversation,
  mayStartDirectMessage,
} from './channels.service';
import { planGroup, type GroupFacts, type GroupPerson } from './group-message-rules';

/** Whoever is asking, as the guard identified them, and who they act as. */
export type GroupActor = {
  authUserId: string;
  accessToken: string;
  orgId: string;
  profileId: string;
};

type LinkRow = { guardian_account_id: string; child_account_id: string };

const CHUNK = 100;

function chunks<T>(items: T[]): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK) {
    result.push(items.slice(start, start + CHUNK));
  }
  return result;
}

function rows<T>(response: { data: unknown; error: { message: string } | null }): T[] {
  if (response.error) throw new InternalServerErrorException(response.error.message);
  return (response.data ?? []) as T[];
}

function toVM({ profileId, name, kind }: GroupPerson): GroupMessagePersonVM {
  return { profileId, name, kind: kind as GroupMessagePersonVM['kind'] };
}

/** Group messages: who may be in one, starting one, and leaving it (ADR-028 §6). */
@Injectable()
export class GroupMessagesService {
  constructor(private readonly channels: ChannelsService) {}

  /** People to choose from, each with the reason they can't be added, if there is one. */
  async options(actor: GroupActor, channelId?: string): Promise<GroupMessageOptionsVM> {
    const service = createSupabaseServiceClient();
    const members = await this.startingPeople(service, actor, channelId);
    const memberIds = new Set(members.map((member) => member.profileId));
    const contacts = (
      await this.channels.getDirectMessageContacts(actor.accessToken, {
        orgId: actor.orgId,
        profileId: actor.profileId,
        includeAll: true,
      })
    ).filter((contact) => !memberIds.has(contact.id));
    const people = await this.loadPeople(
      service,
      actor.orgId,
      contacts.map((contact) => contact.id),
    );
    const facts = await this.loadFacts(service, actor, [...members, ...people]);
    return {
      members: members.map(toVM),
      candidates: people
        .map((person) => {
          const plan = planGroup([...members, person], facts);
          return {
            ...toVM(person),
            problem: plan.problem,
            alsoAdds:
              plan.problem === null
                ? plan.addedGuardians.map((guardian) => guardian.name)
                : [],
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Starts a group, or opens the one these people already have. */
  async start(
    actor: GroupActor,
    chosenIds: string[],
    fromChannelId?: string,
  ): Promise<GroupMessageResultVM> {
    const service = createSupabaseServiceClient();
    const members = await this.startingPeople(service, actor, fromChannelId);
    const memberIds = new Set(members.map((member) => member.profileId));
    const newIds = [...new Set(chosenIds)].filter((id) => !memberIds.has(id));
    if (!newIds.length) throw new BadRequestException('Choose someone to add.');

    const added = await this.loadPeople(service, actor.orgId, newIds);
    const from = members.find((member) => member.profileId === actor.profileId);
    if (!from || added.length !== newIds.length) {
      throw new BadRequestException('Someone you chose can no longer be added.');
    }
    const reachable = await Promise.all(
      added.map((person) =>
        mayStartDirectMessage(
          service,
          actor.orgId,
          { id: from.profileId, account_id: from.accountId, kind: from.kind },
          { id: person.profileId, account_id: person.accountId, kind: person.kind },
        ),
      ),
    );
    if (reachable.includes(false)) {
      throw new ForbiddenException('You can only add people you can message directly.');
    }

    const everyone = [...members, ...added];
    const plan = planGroup(everyone, await this.loadFacts(service, actor, everyone));
    if (plan.problem !== null) throw new BadRequestException(plan.problem);
    if (plan.people.length < 3) {
      throw new BadRequestException('Choose at least two people for a group.');
    }

    await assertMayOpenConversation(service, actor.orgId, {
      id: from.profileId,
      account_id: from.accountId,
      kind: from.kind,
    });
    const { data, error } = await service.rpc('start_group_message', {
      p_org_id: actor.orgId,
      p_actor_profile_id: actor.profileId,
      p_profile_ids: plan.people.map((person) => person.profileId),
      p_continued_from_channel_id: fromChannelId ?? null,
    });
    if (error || !data) {
      throw new InternalServerErrorException(error?.message ?? 'Unable to start a group');
    }
    return {
      ...(data as { channelId: string; created: boolean }),
      addedGuardians: plan.addedGuardians.map((guardian) => guardian.name),
    };
  }

  /** Leaving stays possible while groups are switched off. */
  async leave(actor: GroupActor, channelId: string): Promise<{ left: true }> {
    this.requireIds(actor, channelId);
    const service = createSupabaseServiceClient();
    const access = await resolveConversationAccess({
      supabase: service,
      ...actor,
      channelId,
    });
    if (!access.isMember) throw new NotFoundException('You are not in this group.');
    // An open channel is left the same way from the app; it has no family rule.
    const [channel] = rows<{ kind: string }>(
      await service
        .from('channels')
        .select('kind')
        .eq('org_id', actor.orgId)
        .eq('id', channelId)
        .limit(1),
    );
    if (channel?.kind === 'channel') {
      return this.channels.leaveOpenChannel(actor.authUserId, { ...actor, channelId });
    }
    const { data, error } = await service.rpc('leave_group_message', {
      p_org_id: actor.orgId,
      p_channel_id: channelId,
      p_profile_id: actor.profileId,
    });
    if (error) throw new InternalServerErrorException(error.message);
    if (data === 'needs_guardian') {
      throw new BadRequestException(
        'Your child is in this group, so one parent has to stay. Your child can leave first, or another parent can join.',
      );
    }
    if (data !== 'left') throw new NotFoundException('You are not in this group.');
    return { left: true };
  }

  /** Names the original conversation only to people who were in it. */
  async origin(actor: GroupActor, channelId: string): Promise<GroupMessageOriginVM> {
    this.requireIds(actor, channelId);
    const service = createSupabaseServiceClient();
    await assertConversationAccess({ supabase: service, ...actor, channelId }, 'read');
    const [channel] = rows<{ continued_from_channel_id: string | null }>(
      await service
        .from('channels')
        .select('continued_from_channel_id')
        .eq('org_id', actor.orgId)
        .eq('id', channelId),
    );
    const originId = channel?.continued_from_channel_id;
    if (!originId) return { startedFrom: null };
    const ids = await this.memberIds(service, actor.orgId, originId);
    if (!ids.includes(actor.profileId)) return { startedFrom: null };
    const others = await this.loadPeople(
      service,
      actor.orgId,
      ids.filter((id) => id !== actor.profileId),
      { includeInactive: true },
    );
    return { startedFrom: others.map((person) => person.name) };
  }

  private requireIds(actor: GroupActor, channelId?: string) {
    const ids = [actor.orgId, actor.profileId, ...(channelId ? [channelId] : [])];
    if (!ids.every((id) => isUUID(id))) {
      throw new BadRequestException('Valid orgId, profileId and channelId are required');
    }
  }

  /** Everyone in the conversation being added to, or just whoever starts a new group. */
  private async startingPeople(
    service: SupabaseServiceClient,
    actor: GroupActor,
    channelId?: string,
  ): Promise<GroupPerson[]> {
    this.requireIds(actor, channelId);
    const enabled = await evaluateApiBooleanFlag({
      flagKey: platformFeatureFlagKeys.enableGroupMessages,
      distinctId: actor.profileId,
    });
    if (!enabled) throw new ForbiddenException('Group messages are not available yet.');

    if (channelId) {
      await assertConversationAccess(
        { supabase: service, ...actor, channelId },
        'add-people',
      );
      const ids = await this.memberIds(service, actor.orgId, channelId);
      return this.loadPeople(service, actor.orgId, ids, { includeInactive: true });
    }
    const [me] = await this.loadPeople(service, actor.orgId, [actor.profileId]);
    if (
      !me ||
      !(await canAccessProfileAsActor({
        sessionSupabase: createSupabaseSessionClient(actor.accessToken),
        serviceSupabase: service,
        orgId: actor.orgId,
        profile: { id: me.profileId, org_id: actor.orgId, account_id: me.accountId },
      }))
    ) {
      throw new ForbiddenException('Profile access denied');
    }
    return [me];
  }

  private async memberIds(
    service: SupabaseServiceClient,
    orgId: string,
    channelId: string,
  ): Promise<string[]> {
    return rows<{ profile_id: string }>(
      await service
        .from('channel_members')
        .select('profile_id')
        .eq('org_id', orgId)
        .eq('channel_id', channelId)
        .is('deleted_at', null),
    ).map((row) => row.profile_id);
  }

  /** People by profile or account. Someone suspended or mid-signup can't be added. */
  private async loadPeople(
    service: SupabaseServiceClient,
    orgId: string,
    ids: string[],
    options: { by?: 'id' | 'account_id'; includeInactive?: boolean } = {},
  ): Promise<GroupPerson[]> {
    const pages = await Promise.all(
      chunks(ids).map(async (page) => {
        let query = service
          .from('profiles')
          .select(
            'id, account_id, kind, display_name, first_name, last_name, account:accounts!profiles_account_id_fkey!inner(id)',
          )
          .eq('org_id', orgId)
          .in(options.by ?? 'id', page)
          .is('deleted_at', null);
        if (!options.includeInactive) {
          query = query
            .eq('account.status', 'active')
            .is('account.deleted_at', null)
            .not('account.onboarding_completed_at', 'is', null);
        }
        return rows<{
          id: string;
          account_id: string | null;
          kind: string;
          display_name: string | null;
          first_name: string | null;
          last_name: string | null;
        }>(await query);
      }),
    );
    return pages.flat().map((row) => ({
      profileId: row.id,
      accountId: row.account_id,
      kind: row.kind,
      name:
        row.display_name?.trim() ||
        [row.first_name, row.last_name].filter(Boolean).join(' ').trim() ||
        'Someone',
    }));
  }

  private async loadFacts(
    service: SupabaseServiceClient,
    actor: GroupActor,
    people: GroupPerson[],
  ): Promise<GroupFacts> {
    const startedByStaff = people.some(
      (person) => person.profileId === actor.profileId && person.kind === 'staff',
    );
    const accountsOf = (kind: string) =>
      people.flatMap((person) =>
        person.kind === kind && person.accountId ? [person.accountId] : [],
      );
    const links = (column: keyof LinkRow, accountIds: string[]) =>
      Promise.all(
        chunks([...new Set(accountIds)]).map(async (page) =>
          rows<LinkRow>(
            await service
              .from('family_links')
              .select('guardian_account_id, child_account_id')
              .eq('org_id', actor.orgId)
              .in(column, page)
              .is('deleted_at', null)
              .order('created_at'),
          ),
        ),
      ).then((pages) => pages.flat());

    const [{ messaging }, ofChildren, ofGuardians, taught] = await Promise.all([
      loadOrgMemberPolicies(service, actor.orgId),
      links('child_account_id', accountsOf('child')),
      // Families are only compared for groups staff didn't start.
      startedByStaff ? [] : links('guardian_account_id', accountsOf('guardian')),
      Promise.all(
        (startedByStaff ? [] : people.filter((person) => person.kind === 'educator')).map(
          async (tutor) => {
            const ids = rows<string>(
              await service.rpc('direct_message_connected_profile_ids', {
                p_org_id: actor.orgId,
                p_profile_id: tutor.profileId,
              }),
            );
            return [tutor.profileId, new Set(ids)] as const;
          },
        ),
      ),
    ]);
    const guardianAccounts = [
      ...new Set(ofChildren.map((link) => link.guardian_account_id)),
    ];
    // A guardian who is added may join two brothers' families into one.
    const [ofTheirGuardians, guardians] = await Promise.all([
      startedByStaff ? [] : links('guardian_account_id', guardianAccounts),
      this.loadPeople(service, actor.orgId, guardianAccounts, { by: 'account_id' }),
    ]);
    return {
      startedByStaff,
      studentsMayMessage: messaging.studentDirectMessages !== 'none',
      familyLinks: [...ofChildren, ...ofGuardians, ...ofTheirGuardians].map((link) => ({
        guardianAccountId: link.guardian_account_id,
        childAccountId: link.child_account_id,
      })),
      guardians: new Map(
        guardians
          .filter((person) => person.kind === 'guardian')
          .map((person) => [person.accountId!, person]),
      ),
      taughtBy: new Map(taught),
    };
  }
}
