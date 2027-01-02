/**
 * ADR-040 §8: add-ons an organization switches on. The core package is always on;
 * each add-on is off until an owner switches it on in Settings → Add-ons. The API
 * decides (404 on the endpoints an add-on owns) and returns the organization's
 * add-ons with the caller's access, so the apps follow it and never decide alone.
 * Not a feature flag: a flag says whether the platform has released something, an
 * add-on whether this organization uses it.
 */
export const ORG_ADD_ON_KEYS = [
  'tutor_gifts',
  'dedicated_staff',
  'assessments',
  'community_channels',
  'parent_referrals',
  'lesson_self_service',
] as const;

export type OrgAddOnKey = (typeof ORG_ADD_ON_KEYS)[number];

export const ORG_ADD_ON_DETAILS: Record<
  OrgAddOnKey,
  { label: string; description: string }
> = {
  tutor_gifts: {
    label: 'Tutor gifts',
    description:
      'Families send their tutor a card and a gift through the academy, and the tutor writes back. Staff pass gifts on with tutor pay.',
  },
  dedicated_staff: {
    label: 'Dedicated staff & teams',
    description:
      'A lead and a team for each family and classroom, cover and handover, the Teams pages and each person’s Looks after.',
  },
  assessments: {
    label: 'Assessments',
    description: 'Tests, curriculum and deliveries, for staff and students.',
  },
  community_channels: {
    label: 'Community channels',
    description: 'Community channels for adults, with posts held for review.',
  },
  parent_referrals: {
    label: 'Parent referrals',
    description: 'Referral links for parents, rewards and referral reports.',
  },
  lesson_self_service: {
    label: 'Self-service lesson changes',
    description:
      'Families and tutors reschedule and cancel their own lessons. While it is off, only staff do.',
  },
};

/** The switches inside an add-on. One that was never changed is on (ADR-042 §5). */
export const ORG_ADD_ON_OPTIONS: Partial<
  Record<OrgAddOnKey, ReadonlyArray<{ key: string; label: string; description: string }>>
> = {
  lesson_self_service: [
    {
      key: 'families',
      label: 'Families',
      description:
        'The paying guardian moves and cancels lessons, under each class’s cancellation terms.',
    },
    {
      key: 'tutors',
      label: 'Tutors',
      description:
        'Tutors move and cancel lessons and give a reason. Tutor options can narrow this by tutor or subject.',
    },
  ],
};

export function isOrgAddOnKey(value: unknown): value is OrgAddOnKey {
  return (
    typeof value === 'string' && (ORG_ADD_ON_KEYS as readonly string[]).includes(value)
  );
}

/** One add-on as Settings → Add-ons shows it. */
export interface OrgAddOnVM {
  key: OrgAddOnKey;
  label: string;
  description: string;
  enabled: boolean;
  /** When it was last switched; null if never. */
  changedAt: string | null;
  /** Its own switches, when it has any. */
  options?: OrgAddOnOptionVM[];
}

export interface OrgAddOnOptionVM {
  key: string;
  label: string;
  description: string;
  enabled: boolean;
}

export interface OrgAddOnsVM {
  addOns: OrgAddOnVM[];
  /** Only owners switch add-ons. */
  canManage: boolean;
}

export interface SetOrgAddOnPayload {
  enabled: boolean;
  /** Switches to change; the others keep their setting. */
  options?: Record<string, boolean>;
}

/**
 * Whether an organization has an add-on on, from what the API returned with the
 * caller's access. Off when the API couldn't say: it refuses the add-on's endpoints
 * anyway.
 */
export function hasAddOn(
  access: { addOns?: readonly OrgAddOnKey[] } | null | undefined,
  key: OrgAddOnKey,
): boolean {
  return Boolean(access?.addOns?.includes(key));
}
