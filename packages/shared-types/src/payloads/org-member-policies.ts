/**
 * What tutors, parents and students may do in an organization, set by its admins.
 *
 * Member roles carry no permissions (see org-access.ts): what a member may see comes
 * from their classrooms and family. These rules are organization settings that apply
 * to everyone of a member type, as Slack's workspace settings apply to its members.
 * apps/api enforces each rule where the action happens. The defaults keep the behaviour
 * from before the rules existed, except that students start out limited to their tutors
 * and family (ADR-028).
 */

/** How parents may join by signing up themselves. */
export const PARENT_SIGNUP_RULES = ['open', 'approval', 'invite_only', 'closed'] as const;
/** How tutors may join; tutors always need someone to approve or invite them. */
export const TUTOR_SIGNUP_RULES = ['approval', 'invite_only', 'closed'] as const;
/** How staff may join: with the deployment's staff access code, or by invitation only. */
export const STAFF_SIGNUP_RULES = ['access_code', 'invite_only'] as const;
/** Whom a student may start a direct message with. */
export const STUDENT_DIRECT_MESSAGE_RULES = [
  'anyone',
  'tutors_and_family',
  'none',
] as const;

/**
 * What families see of the staff who lead their family and classrooms (ADR-029), strictest
 * first. `support` shows them, and messages go through support; `direct` also lets the
 * family start a direct message.
 */
export const FAMILY_CONTACT_RULES = ['hidden', 'support', 'direct'] as const;

/** How many days a deleted message, or a message's text before an edit, is kept. */
export const DELETED_MESSAGE_RETENTION_DAYS = [7, 30, 90, 180, 365] as const;

export type ParentSignupRule = (typeof PARENT_SIGNUP_RULES)[number];
export type TutorSignupRule = (typeof TUTOR_SIGNUP_RULES)[number];
export type StaffSignupRule = (typeof STAFF_SIGNUP_RULES)[number];
export type StudentDirectMessageRule = (typeof STUDENT_DIRECT_MESSAGE_RULES)[number];

export type FamilyContactRule = (typeof FAMILY_CONTACT_RULES)[number];
export type DeletedMessageRetentionDays = (typeof DELETED_MESSAGE_RETENTION_DAYS)[number];

export type OrgSignupPolicies = {
  parents: ParentSignupRule;
  tutors: TutorSignupRule;
  staff: StaffSignupRule;
};

export type OrgMessagingPolicies = {
  /** Tutors may start direct messages with other tutors. */
  tutorDirectMessages: boolean;
  /**
   * Whom students may start direct messages with. Only ever people a class or family
   * connects them to, whatever this says.
   */
  studentDirectMessages: StudentDirectMessageRule;
  /** Students may send files and pictures in messages. */
  studentAttachments: boolean;
  /**
   * Days the content of deleted messages and earlier versions stays readable in an audit
   * before it is erased. `purge_deleted_message_content` in the database applies it.
   */
  deletedMessageRetentionDays: DeletedMessageRetentionDays;
  /** For families and classrooms without a setting of their own. */
  familyContact: FamilyContactRule;
};

export type OrgMemberPolicies = {
  signup: OrgSignupPolicies;
  messaging: OrgMessagingPolicies;
};

export type OrgMemberPolicySection = keyof OrgMemberPolicies;

export const DEFAULT_ORG_MEMBER_POLICIES: OrgMemberPolicies = {
  signup: { parents: 'open', tutors: 'approval', staff: 'access_code' },
  messaging: {
    tutorDirectMessages: true,
    studentDirectMessages: 'tutors_and_family',
    studentAttachments: true,
    deletedMessageRetentionDays: 30,
    familyContact: 'hidden',
  },
};

function pick<T extends string | number>(
  allowed: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Stored or submitted rules, with anything missing or unknown set to its default. */
export function normalizeOrgMemberPolicies(raw: unknown): OrgMemberPolicies {
  const source = record(raw);
  const signup = record(source.signup);
  const messaging = record(source.messaging);
  const defaults = DEFAULT_ORG_MEMBER_POLICIES;
  return {
    signup: {
      parents: pick(PARENT_SIGNUP_RULES, signup.parents, defaults.signup.parents),
      tutors: pick(TUTOR_SIGNUP_RULES, signup.tutors, defaults.signup.tutors),
      staff: pick(STAFF_SIGNUP_RULES, signup.staff, defaults.signup.staff),
    },
    messaging: {
      tutorDirectMessages:
        typeof messaging.tutorDirectMessages === 'boolean'
          ? messaging.tutorDirectMessages
          : defaults.messaging.tutorDirectMessages,
      studentDirectMessages: pick(
        STUDENT_DIRECT_MESSAGE_RULES,
        messaging.studentDirectMessages,
        defaults.messaging.studentDirectMessages,
      ),
      studentAttachments:
        typeof messaging.studentAttachments === 'boolean'
          ? messaging.studentAttachments
          : defaults.messaging.studentAttachments,
      deletedMessageRetentionDays: pick(
        DELETED_MESSAGE_RETENTION_DAYS,
        messaging.deletedMessageRetentionDays,
        defaults.messaging.deletedMessageRetentionDays,
      ),
      familyContact: pick(
        FAMILY_CONTACT_RULES,
        messaging.familyContact,
        defaults.messaging.familyContact,
      ),
    },
  };
}

/** Which roles the sign-up screen offers, from the organization's sign-up rules. */
export function selfSignupRoles(
  signup: OrgSignupPolicies,
): Array<'parent' | 'educator' | 'staff'> {
  return [
    ...(signup.parents === 'open' || signup.parents === 'approval'
      ? (['parent'] as const)
      : []),
    ...(signup.tutors === 'approval' ? (['educator'] as const) : []),
    ...(signup.staff === 'access_code' ? (['staff'] as const) : []),
  ];
}

export type OrgMemberPoliciesVM = {
  orgId: string;
  policies: OrgMemberPolicies;
  updatedAt: string | null;
  /** Which sections the caller may change (settings.signup, settings.messaging). */
  canEdit: Record<OrgMemberPolicySection, boolean>;
};

/** One recorded change to who can do what in an organization. */
export type OrgAuditEventVM = {
  id: string;
  action: string;
  /** What changed, in a sentence. */
  summary: string;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type OrgAuditEventsResponse = {
  events: OrgAuditEventVM[];
  /** Pass as `before` for the next, older page; null on the last page. */
  nextCursor: string | null;
};
