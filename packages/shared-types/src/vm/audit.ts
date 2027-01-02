/**
 * The audit log (ADR-031): one record of every change that matters, read through the
 * API by admins (the whole organization), by staff (the history of a record they can
 * open) and by everyone (their own activity).
 */

export const AUDIT_CATEGORIES = [
  'access',
  'billing',
  'booking',
  'classroom',
  'integration',
  'messaging',
  'moderation',
  'profile',
  'safeguarding',
  'security',
  'staffing',
] as const;

export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_CATEGORY_LABELS: Record<AuditCategory, string> = {
  access: 'Roles & rules',
  billing: 'Billing',
  booking: 'Bookings',
  classroom: 'Classrooms',
  integration: 'Integrations',
  messaging: 'Messaging',
  moderation: 'Moderation',
  profile: 'Profiles',
  safeguarding: 'Safeguarding',
  security: 'Account security',
  staffing: 'Dedicated staff',
};

export function isAuditCategory(value: unknown): value is AuditCategory {
  return (
    typeof value === 'string' && (AUDIT_CATEGORIES as readonly string[]).includes(value)
  );
}

/**
 * Actions the API records itself. Database functions and the older logs record
 * others (billing.*, profile.*, live_session.*); every action is declared in the
 * database catalog `audit_actions`.
 */
export const API_AUDIT_ACTIONS = [
  'role.assigned',
  'role.removed',
  'custom_role.created',
  'custom_role.updated',
  'custom_role.deleted',
  'custom_role.assigned',
  'builtin_role.updated',
  'builtin_role.reset',
  'primary_owner.transferred',
  'member_policies.updated',
  'message.moderated',
  'conversation.audited',
  'message_report.viewed',
  'community.post_returned',
  'community.published',
  'community.unpublished',
  'classroom_defaults.updated',
  'tutor_options.updated',
  'tutor_link.issued',
  'tutor_link.revoked',
  'channel.created',
  'channel.updated',
  'channel.archived',
  'channel.restored',
  'channel.deleted',
  'audit.exported',
  'audit.retention_changed',
  'account.email_changed',
  'account.password_changed',
  'account.sessions_revoked',
  'family.renamed',
  'family.archived',
  'family.restored',
  'family.person_updated',
  'family.person_added',
  'family.person_removed',
  'family.relation_changed',
  'org_add_on.changed',
] as const;

export type ApiAuditAction = (typeof API_AUDIT_ACTIONS)[number];

/** Who made a change. */
export type AuditActorKind = 'account' | 'system' | 'provider' | 'job';

/** One field that changed, as before and after values. */
export type AuditChangeVM = {
  field: string;
  before: unknown;
  after: unknown;
};

/** One recorded change. */
export type AuditEventVM = {
  id: string;
  action: string;
  category: AuditCategory;
  /** What changed, in a sentence. */
  summary: string;
  actorKind: AuditActorKind;
  /** The actor's name; "You" in Your activity; null for the system. */
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  changes: AuditChangeVM[];
  details: Record<string, unknown>;
  createdAt: string;
};

export type AuditEventsPageVM = {
  events: AuditEventVM[];
  /** Pass as `before` for the next, older page; null on the last page. */
  nextCursor: string | null;
  /** The categories the reader may filter by. */
  categories: AuditCategory[];
};

/** Records with a History tab. */
export const AUDIT_HISTORY_TARGETS = ['account', 'classroom', 'family'] as const;

export type AuditHistoryTarget = (typeof AUDIT_HISTORY_TARGETS)[number];

export function isAuditHistoryTarget(value: unknown): value is AuditHistoryTarget {
  return (
    typeof value === 'string' &&
    (AUDIT_HISTORY_TARGETS as readonly string[]).includes(value)
  );
}

/**
 * Sign-in activity for the signed-in person, read from Supabase Auth's own audit
 * log (ADR-031 §4), not copied into audit_events.
 */
export const SIGN_IN_ACTIVITY_KINDS = [
  'signed_in',
  'signed_out',
  'password_reset_requested',
  'password_changed',
  'account_changed',
  'sessions_revoked',
] as const;

export type SignInActivityKind = (typeof SIGN_IN_ACTIVITY_KINDS)[number];

export type SignInActivityVM = {
  id: string;
  kind: SignInActivityKind;
  /** What happened, in a sentence. */
  summary: string;
  /** How they signed in, for example `email` or `google`, when Auth records it. */
  method: string | null;
  /** The network address Auth saw, when it recorded one. */
  ipAddress: string | null;
  occurredAt: string;
};

export type SignInActivityVMResponse = {
  events: SignInActivityVM[];
  /** False when this project does not keep Auth's audit log in the database. */
  available: boolean;
};

/**
 * How long an organization keeps its audit log beyond the minimums (security events
 * 2 years, everything else 7). Null keeps the minimums. Never shorter (ADR-031 §7).
 */
export const AUDIT_KEEP_YEARS = [7, 10, 15] as const;

export type AuditKeepYears = (typeof AUDIT_KEEP_YEARS)[number];

export function isAuditKeepYears(value: unknown): value is AuditKeepYears {
  return (AUDIT_KEEP_YEARS as readonly unknown[]).includes(value);
}

export type AuditRetentionVM = {
  keepYears: AuditKeepYears | null;
  /** Needs both `audit.view` and `settings.general`. */
  canEdit: boolean;
  updatedAt: string | null;
};

export type AuditRetentionPayload = { keepYears: AuditKeepYears | null };
