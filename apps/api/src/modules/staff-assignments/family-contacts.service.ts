import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  FAMILY_CONTACT_RULES,
  FAMILY_QUESTION_MAX_LENGTH,
  ORG_PERMISSION_DETAILS,
  type FamilyContactRule,
  type FamilyContactRulePayload,
  type FamilyContactVM,
  type FamilyContactsResponse,
  type FamilyQuestionPayload,
  type FamilyQuestionResponse,
} from '@iconicedu/shared-types';
import { requireOrgPermission } from '@iconicedu/api/lib/auth/org-access';
import { assertDedicatedStaffEnabled } from '@iconicedu/api/lib/staff-assignments/dedicated-staff-flag';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { participantDisplayName } from '@iconicedu/api/modules/channels/admin-channels.service';
import { MessagesService } from '@iconicedu/api/modules/messages/messages.service';
import { avatarOf } from '@iconicedu/api/modules/support/support.service';
import { PrismaService } from '@iconicedu/api/prisma/prisma.service';
import {
  parseStaffTarget,
  staffTargetViewPermission,
  uuidOf,
} from './staff-assignments.service';

type NameRow = {
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};

export type FamilyContactRow = NameRow & {
  staff_profile_id: string;
  avatar_url: string | null;
  family_id: string | null;
  classroom: string | null;
  messaging: 'support' | 'direct';
  away_until: string | null;
  cover: NameRow | null;
};

/** One entry for each person, whatever they lead, as open as the most open of it. */
export function mergeFamilyContacts(rows: FamilyContactRow[]): FamilyContactVM[] {
  const contacts = new Map<string, FamilyContactVM>();
  for (const row of rows) {
    const contact = contacts.get(row.staff_profile_id) ?? {
      profileId: row.staff_profile_id,
      displayName: participantDisplayName(row),
      avatarUrl: avatarOf(row.avatar_url),
      forFamily: false,
      classrooms: [],
      messaging: 'support' as const,
      awayUntil: row.away_until,
      coverName: null,
    };
    if (row.family_id) contact.forFamily = true;
    if (row.classroom && !contact.classrooms.includes(row.classroom)) {
      contact.classrooms.push(row.classroom);
    }
    if (row.messaging === 'direct') contact.messaging = 'direct';
    // The family's own cover comes first, as the family's rows do.
    if (row.cover) contact.coverName ??= participantDisplayName(row.cover);
    contacts.set(row.staff_profile_id, contact);
  }
  return [...contacts.values()];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseFamilyQuestion(body: unknown): FamilyQuestionPayload {
  const input = (body ?? {}) as Record<string, unknown>;
  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (!content) throw new BadRequestException('Write your question first.');
  if (content.length > FAMILY_QUESTION_MAX_LENGTH) {
    throw new BadRequestException(
      `Keep your question under ${FAMILY_QUESTION_MAX_LENGTH} characters.`,
    );
  }
  const clientMessageId = input.clientMessageId;
  if (
    clientMessageId !== undefined &&
    (typeof clientMessageId !== 'string' || !UUID.test(clientMessageId))
  ) {
    throw new BadRequestException('clientMessageId must be a UUID');
  }
  return {
    orgId: uuidOf(input.orgId, 'orgId'),
    content,
    ...(clientMessageId ? { clientMessageId } : {}),
  };
}

export function parseContactRule(body: unknown): FamilyContactRulePayload {
  const input = (body ?? {}) as Record<string, unknown>;
  // Asked for by name: leaving it out must not reset the rule.
  if (
    input.rule !== null &&
    !(FAMILY_CONTACT_RULES as readonly unknown[]).includes(input.rule)
  ) {
    throw new BadRequestException(
      `rule must be null or one of: ${FAMILY_CONTACT_RULES.join(', ')}`,
    );
  }
  return {
    ...parseStaffTarget(input),
    orgId: uuidOf(input.orgId, 'orgId'),
    rule: input.rule as FamilyContactRule | null,
  };
}

/** What families see of their dedicated staff (ADR-029). `family_contacts()` decides. */
@Injectable()
export class FamilyContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: MessagesService,
  ) {}

  /** The signed-in parent's own contacts; nobody else has any. */
  async mine(authUserId: string, orgIdInput: unknown): Promise<FamilyContactsResponse> {
    const orgId = uuidOf(orgIdInput, 'orgId');
    await assertDedicatedStaffEnabled(authUserId);
    const rows = await this.prisma.$queryRaw<FamilyContactRow[]>`
      select c.staff_profile_id, p.display_name, p.first_name, p.last_name, p.avatar_url,
             c.family_id, l.title as classroom, c.messaging, c.away_until::text as away_until,
             case when cover.id is not null then jsonb_build_object(
               'display_name', cover.display_name, 'first_name', cover.first_name,
               'last_name', cover.last_name) end as cover
        from public.accounts a
        join public.profiles me
          on me.account_id = a.id and me.org_id = a.org_id and me.kind = 'guardian'
             and me.deleted_at is null
        cross join lateral public.family_contacts(a.org_id, me.id) with ordinality
             c(staff_profile_id, family_id, learning_space_id, messaging, away_until,
               cover_profile_id, position)
        join public.profiles p on p.id = c.staff_profile_id
        left join public.learning_spaces l on l.id = c.learning_space_id
        left join public.profiles cover on cover.id = c.cover_profile_id
       where a.org_id = ${orgId}::uuid and a.auth_user_id = ${authUserId}::uuid
         and a.status = 'active' and a.deleted_at is null
       order by c.position`;
    return { contacts: mergeFamilyContacts(rows) };
  }

  /**
   * A parent's question from the quick composer. It is a new question in the
   * organization's support channel, which routes it to the family's staff first
   * (ADR-028, ADR-029), exactly as if it had been written there.
   */
  async ask(
    authUserId: string,
    accessToken: string,
    body: unknown,
  ): Promise<FamilyQuestionResponse> {
    const input = parseFamilyQuestion(body);
    await assertDedicatedStaffEnabled(authUserId);
    const [row] = await this.prisma.$queryRaw<
      Array<{ profile_id: string; channel_id: string | null }>
    >`
      select me.id as profile_id,
             (select c.id from public.channels c
               where c.org_id = a.org_id and c.purpose = 'support'
                 and c.status = 'active' and c.deleted_at is null
               order by c.created_at limit 1) as channel_id
        from public.accounts a
        join public.profiles me
          on me.account_id = a.id and me.org_id = a.org_id and me.kind = 'guardian'
             and me.deleted_at is null
       where a.org_id = ${input.orgId}::uuid and a.auth_user_id = ${authUserId}::uuid
         and a.status = 'active' and a.deleted_at is null
       limit 1`;
    if (!row) throw new ForbiddenException('Only parents can ask here.');
    if (!row.channel_id) {
      throw new NotFoundException('Your academy hasn’t set up support yet.');
    }
    const sent = await this.messages.sendTextMessage(authUserId, accessToken, {
      orgId: input.orgId,
      channelId: row.channel_id,
      senderProfileId: row.profile_id,
      content: input.content,
      clientMessageId: input.clientMessageId,
    });
    return { channelId: row.channel_id, messageId: sent.id };
  }

  /** One family's or classroom's own rule, or null to follow the organization's. */
  async setRule(
    authUserId: string,
    body: unknown,
  ): Promise<{ rule: FamilyContactRule | null }> {
    const input = parseContactRule(body);
    await assertDedicatedStaffEnabled(authUserId);
    const access = await requireOrgPermission(authUserId, input.orgId, 'staff.assign');
    const view = staffTargetViewPermission(input);
    if (!access.permissions.includes(view)) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS[view].label} permission required`,
      );
    }
    const { error } = await createSupabaseServiceClient().rpc('set_family_contact_rule', {
      p_org_id: input.orgId,
      p_family_id: input.familyId ?? null,
      p_learning_space_id: input.learningSpaceId ?? null,
      p_rule: input.rule,
      p_actor_account_id: access.accountId,
    });
    if (error) {
      if (error.code === 'P0002') throw new NotFoundException(error.message);
      throw new InternalServerErrorException('Could not save what families see');
    }
    return { rule: input.rule };
  }
}
