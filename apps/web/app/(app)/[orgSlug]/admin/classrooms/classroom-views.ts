import {
  Archive,
  CirclePause,
  CirclePlay,
  School,
  UserCheck,
  UserRoundX,
} from 'lucide-react';

import {
  editorHref,
  resolveListView,
} from '@iconicedu/web/components/admin/admin-list-views';

/**
 * Preset views of the Classrooms list, opened from dedicated Status pages.
 * A view fixes the status filter; search and the participant filter stay available.
 * `mine` and `needs-lead` follow dedicated staff (enable-dedicated-staff) and leave out
 * archived classrooms.
 */
export const CLASSROOM_VIEWS = {
  all: {
    label: 'All classrooms',
    title: 'Classrooms',
    description: 'Manage learning spaces, subjects, participants, and schedules.',
    status: 'all',
    icon: School,
  },
  mine: {
    label: 'Mine',
    title: 'My classrooms',
    description: 'Classrooms you lead, or are on the team for.',
    status: 'all',
    icon: UserCheck,
  },
  'needs-lead': {
    label: 'Needs a lead',
    title: 'Classrooms that need a lead',
    description: 'Nobody leads these, or their lead can’t act right now.',
    status: 'all',
    icon: UserRoundX,
  },
  active: {
    label: 'Active',
    title: 'Active classrooms',
    description: 'Classrooms that are running and meeting on their schedule.',
    status: 'active',
    icon: CirclePlay,
  },
  paused: {
    label: 'Paused',
    title: 'Paused classrooms',
    description: 'Classrooms on hold; their schedule does not run.',
    status: 'paused',
    icon: CirclePause,
  },
  archived: {
    label: 'Archived',
    title: 'Archived classrooms',
    description: 'Finished classrooms, kept for records.',
    status: 'archived',
    icon: Archive,
  },
} as const;

export type ClassroomViewId = keyof typeof CLASSROOM_VIEWS;

export const CLASSROOM_LIST_VIEW_IDS = ['all'] as const;
export const CLASSROOM_STAFF_VIEW_IDS = ['mine', 'needs-lead'] as const;
export const CLASSROOM_STATUS_VIEW_IDS = ['active', 'paused', 'archived'] as const;

/** The view a `?view=` (or `?from=`) value names; anything unknown is all classrooms. */
export function resolveClassroomView(
  value: string | string[] | undefined,
): ClassroomViewId {
  return resolveListView(CLASSROOM_VIEWS, value, 'all');
}

export function classroomListHref(orgSlug: string, view: ClassroomViewId): string {
  const base = `/${orgSlug}/admin/classrooms`;
  return view === 'all' ? base : `${base}/${view}`;
}

/** The classroom editor (or `new`), remembering the list it was opened from. */
export function classroomEditHref(
  orgSlug: string,
  classroomId: string,
  from: ClassroomViewId,
): string {
  return editorHref(
    `/${orgSlug}/admin/classrooms/${encodeURIComponent(classroomId)}`,
    from,
  );
}
