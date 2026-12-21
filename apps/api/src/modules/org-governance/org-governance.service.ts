import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  ORG_PERMISSION_DETAILS,
  ORG_ROLE_DETAILS,
  POSTING_PAUSE_OPTIONS,
  normalizeOrgMemberPolicies,
  type OrgAuditEventVM,
  type OrgAuditEventsResponse,
  type OrgMemberPolicies,
  type OrgMemberPoliciesVM,
  type OrgMemberPolicySection,
  type OrgPermissionKey,
  type RoleKey,
} from '@iconicedu/shared-types';
import { loadOrgAccess } from '@iconicedu/api/lib/auth/org-access';
import { recordOrgAuditEvent } from '@iconicedu/api/lib/org/audit-log';
import { loadOrgMemberPolicies } from '@iconicedu/api/lib/org/member-policies';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/** The permission that lets someone change each section of the member rules. */
export const MEMBER_POLICY_SECTION_PERMISSIONS: Record<
  OrgMemberPolicySection,
  OrgPermissionKey
> = {
  signup: 'settings.signup',
  messaging: 'settings.messaging',
};

const AUDIT_PAGE_SIZE = 50;

type AuditRow = {
  id: string;
  actor_account_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
};

type ProfileNameRow = {
  account_id: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
};

function profileName(row: ProfileNameRow): string | null {
  return (
    row.display_name?.trim() ||
    [row.first_name, row.last_name].filter(Boolean).join(' ').trim() ||
    null
  );
}

function roleLabel(value: unknown): string {
  return typeof value === 'string' && value in ORG_ROLE_DETAILS
    ? ORG_ROLE_DETAILS[value as RoleKey].label
    : String(value ?? 'a role');
}

function channelName(details: Record<string, unknown>): string {
  return typeof details.topic === 'string' ? `“${details.topic}”` : 'a conversation';
}

function nameIn(value: unknown): string {
  return typeof value === 'string' && value ? value : 'someone';
}

function hoursLabel(hours: number): string {
  return (
    POSTING_PAUSE_OPTIONS.find((option) => option.hours === hours)?.label ??
    `${hours} hours`
  );
}

/** One sentence for an audit event, naming the people it concerns. */
export function describeAuditEvent(
  row: Pick<AuditRow, 'action' | 'target_type' | 'target_id' | 'details'>,
  names: ReadonlyMap<string, string>,
): string {
  const details = row.details ?? {};
  const person =
    (row.target_type === 'account' && row.target_id && names.get(row.target_id)) ||
    'someone';
  const roleName = typeof details.name === 'string' ? details.name : 'a custom role';
  switch (row.action) {
    case 'role.assigned':
      return `Made ${person} ${roleLabel(details.roleKey)}`;
    case 'role.removed':
      return `Removed ${roleLabel(details.roleKey)} from ${person}`;
    case 'custom_role.created':
      return `Created the custom role ${roleName}`;
    case 'custom_role.updated':
      return `Changed the custom role ${roleName}`;
    case 'custom_role.deleted':
      return `Deleted the custom role ${roleName}`;
    case 'custom_role.assigned':
      return details.customRoleId
        ? `Gave ${person} a custom role`
        : `Removed ${person}’s custom role`;
    case 'builtin_role.updated':
      return `Changed what ${roleLabel(row.target_id)} can do`;
    case 'builtin_role.reset':
      return `Reset ${roleLabel(row.target_id)} to its default permissions`;
    case 'primary_owner.transferred':
      return `Made ${person} the primary owner`;
    case 'member_policies.updated':
      return details.section === 'signup'
        ? 'Changed the sign-up rules'
        : 'Changed the messaging rules';
    case 'message.moderated':
      return details.reportId
        ? 'Removed a reported message'
        : 'Deleted someone else’s message';
    case 'message_report.viewed':
      return 'Read a report about a private conversation';
    case 'community.post_approved':
      return 'Approved a community post';
    case 'community.post_returned':
      return 'Sent back a community post';
    case 'community.published':
      return 'Asked to publish a community answer';
    case 'community.unpublished':
      return 'Took down a published answer';
    case 'message_report.closed':
      return details.outcome === 'actioned'
        ? 'Closed a message report after acting on it'
        : 'Closed a message report without action';
    case 'member.posting_paused':
      return `Paused posting for ${person}${typeof details.hours === 'number' ? ` for ${hoursLabel(details.hours)}` : ''}`;
    case 'member.posting_resumed':
      return `Let ${person} post again`;
    case 'member.suspended':
      return `Suspended ${person}`;
    case 'member.unsuspended':
      return `Restored ${person}’s account`;
    case 'conversation.audited': {
      const people = Array.isArray(details.participants)
        ? details.participants.filter((name) => typeof name === 'string').join(', ')
        : '';
      const reason =
        typeof details.reason === 'string' ? `. Reason: ${details.reason}` : '';
      return `Read the private messages of ${people || 'a conversation'}${reason}`;
    }
    case 'classroom_defaults.updated':
      return 'Changed the classroom defaults';
    case 'staff_assignments.updated':
      if (details.automatic === true) {
        return `Gave ${nameIn(details.name)} the lead for new families`;
      }
      return `Changed the dedicated staff of ${typeof details.name === 'string' ? details.name : 'a family or classroom'}`;
    case 'staff_assignments.default_lead':
      return details.profileId
        ? `Chose ${nameIn(details.name)} as the lead for new families`
        : 'Stopped giving new families a lead';
    case 'staff_assignments.handed_over':
      return `Handed over the work of ${nameIn(details.fromName)} to ${nameIn(details.toName)}`;
    case 'staff_away.added':
      return `Set ${nameIn(details.name)} as away from ${String(details.from)} to ${String(details.to)}`;
    case 'staff_away.removed':
      return `Removed the time away of ${nameIn(details.name)}, ${String(details.from)} to ${String(details.to)}`;
    case 'family_contact.updated':
      return `Changed what families see of their contact for ${nameIn(details.name)}`;
    case 'channel.created':
      return `Created the channel ${channelName(details)}`;
    case 'channel.updated':
      return `Changed the channel ${channelName(details)}`;
    case 'channel.archived':
      return `Archived ${channelName(details)}`;
    case 'channel.restored':
      return `Restored ${channelName(details)}`;
    case 'channel.deleted':
      return `Deleted ${channelName(details)}`;
    default:
      return row.action;
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `before` is `<created_at>|<id>` from the previous page; anything else is refused. */
export function parseAuditCursor(value: string): { createdAt: string; id: string } {
  const [createdAt = '', id = ''] = value.split('|');
  if (Number.isNaN(Date.parse(createdAt)) || !UUID_PATTERN.test(id)) {
    throw new BadRequestException('Invalid cursor');
  }
  // Normalized, so nothing but a timestamp reaches the filter string.
  return { createdAt: new Date(createdAt).toISOString(), id: id.toLowerCase() };
}

@Injectable()
export class OrgGovernanceService {
  /** The member rules, for anyone who may change at least one section of them. */
  async getPolicies(authUserId: string, orgId: string): Promise<OrgMemberPoliciesVM> {
    const access = await loadOrgAccess(authUserId, orgId);
    const canEdit = {
      signup: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.signup),
      messaging: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.messaging),
    };
    if (!canEdit.signup && !canEdit.messaging) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['settings.signup'].label} or ${ORG_PERMISSION_DETAILS['settings.messaging'].label} permission required`,
      );
    }
    const { updatedAt, ...policies } = await loadOrgMemberPolicies(
      createSupabaseServiceClient(),
      orgId,
    );
    return { orgId, policies, updatedAt, canEdit };
  }

  /** Replaces one section of the member rules, and records the change. */
  async updateSection(
    authUserId: string,
    orgId: string,
    section: OrgMemberPolicySection,
    value: unknown,
  ): Promise<OrgMemberPoliciesVM> {
    const permission = MEMBER_POLICY_SECTION_PERMISSIONS[section];
    if (
      !Object.prototype.hasOwnProperty.call(MEMBER_POLICY_SECTION_PERMISSIONS, section) ||
      !permission
    )
      throw new BadRequestException('Unknown rules section');
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes(permission)) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS[permission].label} permission required`,
      );
    }

    const supabase = createSupabaseServiceClient();
    const loaded = await loadOrgMemberPolicies(supabase, orgId);
    const current: OrgMemberPolicies = {
      signup: loaded.signup,
      messaging: loaded.messaging,
    };
    const next: OrgMemberPolicies = normalizeOrgMemberPolicies({
      ...current,
      // A page from before a rule existed leaves that rule as it is.
      [section]: {
        ...current[section],
        ...(value && typeof value === 'object' ? value : {}),
      },
    });
    const now = new Date().toISOString();
    const { error } = await supabase.from('org_member_policies').upsert(
      {
        org_id: orgId,
        policies: next,
        updated_by: access.accountId,
        updated_at: now,
      },
      { onConflict: 'org_id' },
    );
    if (error) throw new InternalServerErrorException('Could not save the rules');
    await recordOrgAuditEvent(supabase, {
      orgId,
      actorAccountId: access.accountId,
      action: 'member_policies.updated',
      targetType: 'member_policies',
      targetId: section,
      details: { section, before: current[section], after: next[section] },
    });
    return {
      orgId,
      policies: next,
      updatedAt: now,
      canEdit: {
        signup: access.permissions.includes(MEMBER_POLICY_SECTION_PERMISSIONS.signup),
        messaging: access.permissions.includes(
          MEMBER_POLICY_SECTION_PERMISSIONS.messaging,
        ),
      },
    };
  }

  /** Newest first, a page at a time (`before` is the last page's `nextCursor`). */
  async listAuditEvents(
    authUserId: string,
    orgId: string,
    before?: string | null,
  ): Promise<OrgAuditEventsResponse> {
    const access = await loadOrgAccess(authUserId, orgId);
    if (!access.permissions.includes('audit.view')) {
      throw new ForbiddenException(
        `${ORG_PERMISSION_DETAILS['audit.view'].label} permission required`,
      );
    }
    const cursor = before ? parseAuditCursor(before) : null;

    const supabase = createSupabaseServiceClient();
    let query = supabase
      .from('org_audit_events')
      .select('id, actor_account_id, action, target_type, target_id, details, created_at')
      .eq('org_id', orgId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(AUDIT_PAGE_SIZE + 1);
    // Events sharing a timestamp are ordered by id, so a page never skips one.
    if (cursor) {
      query = query.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const { data, error } = await query.returns<AuditRow[]>();
    if (error) throw new InternalServerErrorException('Could not load the audit log');

    const rows = (data ?? []).slice(0, AUDIT_PAGE_SIZE);
    const accountIds = new Set<string>();
    rows.forEach((row) => {
      if (row.actor_account_id) accountIds.add(row.actor_account_id);
      if (row.target_type === 'account' && row.target_id) accountIds.add(row.target_id);
    });
    const names = new Map<string, string>();
    if (accountIds.size) {
      const { data: profiles, error: profileError } = await supabase
        .from('profiles')
        .select('account_id, display_name, first_name, last_name')
        .eq('org_id', orgId)
        .in('account_id', [...accountIds])
        .is('deleted_at', null)
        .returns<ProfileNameRow[]>();
      if (profileError) throw new InternalServerErrorException('Could not load names');
      (profiles ?? []).forEach((profile) => {
        const name = profileName(profile);
        if (name && !names.has(profile.account_id)) names.set(profile.account_id, name);
      });
    }

    const events: OrgAuditEventVM[] = rows.map((row) => ({
      id: row.id,
      action: row.action,
      summary: describeAuditEvent(row, names),
      actorName: row.actor_account_id ? (names.get(row.actor_account_id) ?? null) : null,
      targetType: row.target_type,
      targetId: row.target_id,
      details: row.details ?? {},
      createdAt: row.created_at,
    }));
    return {
      events,
      nextCursor:
        (data ?? []).length > AUDIT_PAGE_SIZE && rows.length
          ? `${rows.at(-1)!.created_at}|${rows.at(-1)!.id}`
          : null,
    };
  }
}
