import { Archive, Briefcase, GraduationCap, Hourglass, User, Users } from 'lucide-react';

/**
 * Preset views of the Users list, opened from dedicated People and Status pages.
 * A view fixes the role or status filter; the other filters stay available.
 */
export const USER_VIEWS = {
  all: {
    label: 'All users',
    title: 'Users',
    description: 'Manage all enrolled users, families, educators, and staff.',
    role: 'all',
    status: 'all',
    icon: Users,
  },
  parents: {
    label: 'Parents',
    title: 'Parents',
    description: 'Guardians and the children they look after.',
    role: 'guardian',
    status: 'all',
    icon: Users,
  },
  students: {
    label: 'Students',
    title: 'Students',
    description: 'Learners and their guardians.',
    role: 'child',
    status: 'all',
    icon: User,
  },
  tutors: {
    label: 'Tutors',
    title: 'Tutors',
    description: 'Educators who teach classes.',
    role: 'educator',
    status: 'all',
    icon: GraduationCap,
  },
  staff: {
    label: 'Staff',
    title: 'Staff',
    description: 'People who run the academy.',
    role: 'staff',
    status: 'all',
    icon: Briefcase,
  },
  pending: {
    label: 'Pending activation',
    title: 'Pending activation',
    description: 'People who were invited but have not activated their account yet.',
    role: 'all',
    status: 'invited',
    icon: Hourglass,
  },
  archived: {
    label: 'Archived',
    title: 'Archived users',
    description: 'Deleted accounts, kept for records.',
    role: 'all',
    status: 'archived',
    icon: Archive,
  },
} as const;

export type UserViewId = keyof typeof USER_VIEWS;

export const PEOPLE_VIEW_IDS = ['all', 'parents', 'students', 'tutors', 'staff'] as const;
export const STATUS_VIEW_IDS = ['pending', 'archived'] as const;

/** The view a legacy `?view=` value opens; anything unknown opens all users. */
export function resolveUserView(view: string | string[] | undefined): UserViewId {
  return typeof view === 'string' && view in USER_VIEWS ? (view as UserViewId) : 'all';
}

const VIEW_BY_KIND: Record<string, UserViewId> = {
  guardian: 'parents',
  child: 'students',
  educator: 'tutors',
  staff: 'staff',
};

/** The People view a person of this kind is listed under. */
export function userViewForKind(kind: string | null | undefined): UserViewId {
  return (kind && VIEW_BY_KIND[kind]) || 'all';
}

/** The users list for a view. */
export function userListHref(orgSlug: string, view: UserViewId): string {
  const base = `/${orgSlug}/admin/users`;
  return view === 'all' ? base : `${base}/${view}`;
}

/** The user editor, remembering the list it was opened from. */
export function userEditHref(
  orgSlug: string,
  accountId: string,
  from: UserViewId,
): string {
  return `/${orgSlug}/admin/users/${encodeURIComponent(accountId)}?from=${from}`;
}

/**
 * The list the editor returns to: the one it was opened from (`?from=`), or
 * the person's People view when the editor was opened by a direct link.
 */
export function editorListView(
  from: string | string[] | undefined,
  kind: string | null | undefined,
): UserViewId {
  if (typeof from === 'string' && from in USER_VIEWS) return from as UserViewId;
  return userViewForKind(kind);
}
