import { Archive, CirclePause, CirclePlay, School } from 'lucide-react';

import {
  editorHref,
  resolveListView,
} from '@iconicedu/web/components/admin/admin-list-views';

/**
 * Preset views of the Classrooms list, opened from dedicated Status pages.
 * A view fixes the status filter; search and the participant filter stay available.
 */
export const CLASSROOM_VIEWS = {
  all: {
    label: 'All classrooms',
    title: 'Classrooms',
    description: 'Manage learning spaces, subjects, participants, and schedules.',
    status: 'all',
    icon: School,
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
