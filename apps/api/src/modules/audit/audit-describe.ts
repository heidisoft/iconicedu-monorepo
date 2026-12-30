import {
  ORG_PERMISSION_DETAILS,
  ORG_ROLE_DETAILS,
  isStaffTeamPermissionKey,
  POSTING_PAUSE_OPTIONS,
  TUTOR_OPTIONS,
  isTutorOptionKey,
  isOrgAddOnKey,
  ORG_ADD_ON_DETAILS,
  ORG_ADD_ON_OPTIONS,
  type AuditChangeVM,
  type RoleKey,
} from '@iconicedu/shared-types';

/** What a sentence about an event needs. */
export type AuditDescribable = {
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  after_values?: unknown;
};

/** `billing.payment_method_removed` → `Payment method removed`. */
export function humanizeAction(action: string): string {
  const name = action.includes('.') ? action.slice(action.indexOf('.') + 1) : action;
  const words = name.replace(/[._]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

function humanizeField(field: string): string {
  return field
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
}

const FAMILY_PERSON_FIELDS: Record<string, string> = {
  displayName: 'display name',
  firstName: 'first name',
  lastName: 'last name',
  email: 'email',
  phoneE164: 'phone',
  gradeLevel: 'grade',
};

const FAMILY_RELATION_WORDS: Record<string, string> = {
  guardian: 'parent',
  legal_guardian: 'legal guardian',
  caregiver: 'caregiver',
  relative: 'relative',
  other: 'other',
};

const PROFILE_TABLE_LABELS: Record<string, string> = {
  profiles: 'a profile',
  families: 'a family',
  family_links: 'a family link',
  accounts: 'account details',
};

function describeOtherEvent(row: AuditDescribable): string {
  const details = row.details ?? {};
  if (row.action.startsWith('profile.')) {
    const table = typeof details.table === 'string' ? details.table : '';
    const what = PROFILE_TABLE_LABELS[table] ?? 'profile details';
    const fields = Array.isArray(details.fields)
      ? details.fields.filter((field): field is string => typeof field === 'string')
      : [];
    if (row.action === 'profile.created') return `Added ${what}`;
    if (row.action === 'profile.deleted') return `Removed ${what}`;
    return fields.length
      ? `Changed ${what}: ${fields.map(humanizeField).join(', ')}`
      : `Changed ${what}`;
  }
  switch (row.action) {
    case 'live_session.mute_participant':
      return `Muted ${nameIn(details.targetDisplayName)} in a live session`;
    case 'live_session.end_session_for_all':
      return 'Ended a live session for everyone';
    case 'live_session.recording_started':
      return 'Started recording a live session';
    case 'audit.exported':
      return 'Exported the audit log';
    case 'audit.retention_changed': {
      const years = (row.after_values as { keepYears?: unknown } | null)?.keepYears;
      return typeof years === 'number'
        ? `Set the audit log to be kept for ${years} years`
        : 'Set the audit log to be kept for the minimum time';
    }
    case 'account.email_changed':
      return 'Changed the account email';
    case 'account.password_changed':
      return 'Changed the account password';
    case 'account.sessions_revoked':
      return 'Signed out of every device';
    default:
      return humanizeAction(row.action);
  }
}

const MAX_CHANGES = 20;

/** The fields that differ between two snapshots, in the order they appear. */
export function auditChanges(before: unknown, after: unknown): AuditChangeVM[] {
  const from = isRecord(before) ? before : {};
  const to = isRecord(after) ? after : {};
  const fields = [...new Set([...Object.keys(from), ...Object.keys(to)])];
  return fields
    .filter((field) => JSON.stringify(from[field]) !== JSON.stringify(to[field]))
    .slice(0, MAX_CHANGES)
    .map((field) => ({ field, before: from[field] ?? null, after: to[field] ?? null }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  row: AuditDescribable,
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
      // Channels are recorded by name, private conversations by the people in them.
      if (typeof details.title === 'string')
        return `Audited the messages in ${details.title}${reason}`;
      return `Read the private messages of ${people || 'a conversation'}${reason}`;
    }
    case 'classroom_defaults.updated':
      return 'Changed the classroom defaults';
    case 'org_add_on.changed': {
      const addOn = String(details.addOn);
      const label = isOrgAddOnKey(addOn) ? ORG_ADD_ON_DETAILS[addOn].label : 'an add-on';
      const switches = details.optionsAfter as Record<string, boolean> | undefined;
      if (switches && details.before === details.after && isOrgAddOnKey(addOn)) {
        const before = (details.optionsBefore ?? {}) as Record<string, boolean>;
        const changed = (ORG_ADD_ON_OPTIONS[addOn] ?? []).filter(
          ({ key }) => (before[key] ?? true) !== (switches[key] ?? true),
        );
        return changed
          .map(
            (option) =>
              `${(switches[option.key] ?? true) ? 'Turned on' : 'Turned off'} ${label} for ${option.label.toLowerCase()}`,
          )
          .join('. ');
      }
      return `${details.after ? 'Turned on' : 'Turned off'} ${label}`;
    }
    case 'tutor_options.updated': {
      const option = String(details.option);
      const label = isTutorOptionKey(option)
        ? TUTOR_OPTIONS[option].label.toLowerCase()
        : 'a tutor option';
      const subjectName =
        typeof details.subjectName === 'string' ? details.subjectName : null;
      const where =
        typeof details.tutorName === 'string'
          ? ` for ${details.tutorName}${subjectName ? ` in ${subjectName}` : ''}`
          : subjectName
            ? ` for ${subjectName}`
            : ' for every tutor';
      const enabled = (row.after_values as { enabled?: unknown } | null | undefined)
        ?.enabled;
      if (enabled === true) return `Turned on ${label}${where}`;
      if (enabled === false) return `Turned off ${label}${where}`;
      return `Set ${label}${where} to follow the wider setting`;
    }
    case 'tutor_link.issued': {
      const whose =
        typeof details.tutorName === 'string' ? `${details.tutorName}’s` : 'a';
      return details.replacedCodeId
        ? `Replaced ${whose} invitation link`
        : `Created ${whose} invitation link`;
    }
    case 'tutor_link.revoked': {
      const whose =
        typeof details.tutorName === 'string' ? `${details.tutorName}’s` : 'a';
      return `Turned off ${whose} invitation link`;
    }
    case 'staff_assignments.updated':
      if (details.automatic === true) {
        return `Gave ${nameIn(details.name)} the lead for new families`;
      }
      if (typeof details.fromTeam === 'string') {
        return `Gave the new family ${nameIn(details.name)} a lead from ${nameIn(details.fromTeam)}`;
      }
      if (details.fromBooking === true) {
        return `Gave the booked classroom ${nameIn(details.name)} its family’s lead`;
      }
      return `Changed the dedicated staff of ${typeof details.name === 'string' ? details.name : 'a family or classroom'}`;
    case 'staff_assignments.default_lead':
      return details.profileId
        ? `Chose ${nameIn(details.name)} as the lead for new families`
        : 'Stopped giving new families a lead';
    case 'staff_assignments.handed_over':
      return `Handed over the work of ${nameIn(details.fromName)} to ${nameIn(details.toName)}`;
    case 'staff_team.created':
      return `Created the staff team ${nameIn(details.name)}`;
    case 'staff_team.updated':
      if (typeof details.newTutor === 'string') {
        return `Added ${nameIn(details.newTutor)}, who just signed up as a tutor, to the staff team ${nameIn(details.name)}`;
      }
      if (typeof details.newFamily === 'string') {
        return `Added the new family ${nameIn(details.newFamily)} to the staff team ${nameIn(details.name)}`;
      }
      return typeof details.previousName === 'string'
        ? `Renamed the staff team ${nameIn(details.previousName)} to ${nameIn(details.name)}`
        : `Changed the staff team ${nameIn(details.name)}`;
    case 'staff_team.archived':
      return `Archived the staff team ${nameIn(details.name)}`;
    case 'staff_team.permissions_changed': {
      const said = (value: unknown) =>
        typeof value === 'string' && value
          ? value
              .split(', ')
              .map((key) =>
                isStaffTeamPermissionKey(key) ? ORG_PERMISSION_DETAILS[key].label : key,
              )
              .join(', ')
          : null;
      const parts = [
        said(details.added) ? `gave it ${said(details.added)}` : null,
        said(details.removed) ? `took away ${said(details.removed)}` : null,
      ].filter(Boolean);
      return parts.length
        ? `Changed what the staff team ${nameIn(details.name)} may do: ${parts.join('; ')}`
        : `Changed the kind of the staff team ${nameIn(details.name)}`;
    }
    case 'support_routing.updated':
      return 'Changed which teams answer support topics';
    case 'staff_team.new_tutors':
      return details.name
        ? `Chose ${nameIn(details.name)} as the team for new tutors`
        : 'Stopped putting new tutors on a team';
    case 'staff_team.new_families':
      return details.name
        ? `Chose ${nameIn(details.name)} as the team for new families`
        : 'Stopped putting new families on a team';
    case 'staff_away.added':
      return `Set ${nameIn(details.name)} as away from ${String(details.from)} to ${String(details.to)}`;
    case 'staff_away.removed':
      return `Removed the time away of ${nameIn(details.name)}, ${String(details.from)} to ${String(details.to)}`;
    case 'family.person_updated': {
      const fields = Array.isArray(details.fields)
        ? details.fields.filter((field): field is string => typeof field === 'string')
        : [];
      const what = fields.map((field) => FAMILY_PERSON_FIELDS[field] ?? field).join(', ');
      return `Changed ${nameIn(details.name)}: ${what || 'details'}`;
    }
    case 'family.person_added':
      return `Added ${nameIn(details.name)} to the family as a ${
        details.role === 'child' ? 'child' : 'guardian'
      }`;
    case 'family.person_removed':
      return `Removed ${nameIn(details.name)} from the family`;
    case 'family.relation_changed': {
      const pair = `${nameIn(details.guardianName)} and ${nameIn(details.childName)}`;
      const relation = FAMILY_RELATION_WORDS[String(details.relation)];
      return relation
        ? `Changed how ${pair} are related: ${relation}`
        : `Unlinked ${pair}`;
    }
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
      return describeOtherEvent(row);
  }
}
