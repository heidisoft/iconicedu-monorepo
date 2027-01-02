import { Archive, House, UserCheck, UserRoundX } from 'lucide-react';

/**
 * Preset views of the Families list. `mine` and `needs-lead` follow dedicated staff
 * (ADR-036); `archived` lists archived families (ADR-040 §1), the others active ones.
 */
export const FAMILY_VIEWS = {
  all: {
    label: 'Manage families',
    title: 'Families',
    description: 'View and manage family groups, guardians, and their children.',
    icon: House,
  },
  mine: {
    label: 'My families',
    title: 'My families',
    description: 'Families you lead, or are on the team for.',
    icon: UserCheck,
  },
  'needs-lead': {
    label: 'Needs a lead',
    title: 'Families that need a lead',
    description: 'Nobody leads these, or their lead can’t act right now.',
    icon: UserRoundX,
  },
  archived: {
    label: 'Archived',
    title: 'Archived families',
    description: 'Families that left, kept for records. Restore one to bring it back.',
    icon: Archive,
  },
} as const;

export type FamilyViewId = keyof typeof FAMILY_VIEWS;

/** The view a family page was opened from (`?from=`), for its back link and menu. */
export function resolveFamilyView(from: string | string[] | undefined): FamilyViewId {
  const value = Array.isArray(from) ? from[0] : from;
  return value && Object.prototype.hasOwnProperty.call(FAMILY_VIEWS, value)
    ? (value as FamilyViewId)
    : 'all';
}

/** A family's own page (ADR-040 §1), remembering the list it was opened from. */
export function familyPageHref(orgSlug: string, familyId: string, from: FamilyViewId) {
  const base = `/${orgSlug}/admin/users/families/${encodeURIComponent(familyId)}`;
  return from === 'all' ? base : `${base}?from=${from}`;
}

export function familyListHref(orgSlug: string, view: FamilyViewId): string {
  const base = `/${orgSlug}/admin/users/families`;
  return view === 'all' ? base : `${base}/${view}`;
}
