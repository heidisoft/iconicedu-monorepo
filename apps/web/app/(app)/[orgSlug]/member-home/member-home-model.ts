import type { UserProfileVM } from '@iconicedu/shared-types';

import {
  isOpenSession,
  type HomeSession,
  type HomeViewer,
} from '@iconicedu/web/app/(app)/[orgSlug]/home/home-model';

export type MemberViewer = Exclude<HomeViewer, 'staff'>;

export function memberViewer(kind: UserProfileVM['kind'] | undefined): MemberViewer {
  if (kind === 'educator') return 'tutor';
  if (kind === 'child') return 'student';
  return 'parent';
}

export type MemberHomeChild = {
  id: string;
  name: string;
  /** "Tomorrow at 9:00 AM", or null with nothing this week or next. */
  next: string | null;
};

export function parentChildren(
  profile: UserProfileVM | null,
): Array<{ id: string; name: string }> {
  if (profile?.kind !== 'guardian') return [];
  return (profile.children?.items ?? []).map((child) => ({
    id: child.ids.id,
    name: child.profile.firstName?.trim() || child.profile.displayName,
  }));
}

/** Each child with their next session, so a child with nothing booked stands out. */
export function childrenWithNextSession(
  children: Array<{ id: string; name: string }>,
  sessions: HomeSession[],
): MemberHomeChild[] {
  return children.map((child) => {
    const next = sessions.find(
      ({ item }) =>
        isOpenSession(item) &&
        item.people.some(({ id, role }) => id === child.id && role === 'child'),
    );
    return { ...child, next: next ? `${next.day} at ${next.time}` : null };
  });
}

export type MemberHomeShortcut = {
  id:
    | 'book'
    | 'billing'
    | 'family'
    | 'teaching'
    | 'earnings'
    | 'notifications'
    | 'profile';
  label: string;
} & ({ href: string } | { settingsTab: 'family' | 'account' });

export function memberShortcuts(
  viewer: MemberViewer,
  orgSlug: string,
): MemberHomeShortcut[] {
  const base = `/${orgSlug}`;
  const notifications: MemberHomeShortcut = {
    id: 'notifications',
    label: 'Notifications',
    href: `${base}/notifications`,
  };
  const profile: MemberHomeShortcut = {
    id: 'profile',
    label: 'My account',
    settingsTab: 'account',
  };
  if (viewer === 'tutor')
    return [
      { id: 'teaching', label: 'Availability and rates', href: `${base}/teaching` },
      { id: 'earnings', label: 'Earnings', href: `${base}/earnings` },
      notifications,
      profile,
    ];
  if (viewer === 'student') return [notifications, profile];
  return [
    { id: 'book', label: 'Book a class', href: `${base}/book` },
    { id: 'billing', label: 'Billing', href: `${base}/billing` },
    notifications,
    { id: 'family', label: 'My family', settingsTab: 'family' },
  ];
}
