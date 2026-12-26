import { describe, expect, it } from 'vitest';
import type { UserProfileVM } from '@iconicedu/shared-types';

import type { HomeSession } from '@iconicedu/web/app/(app)/[orgSlug]/home/home-model';
import {
  childrenWithNextSession,
  memberShortcuts,
  memberViewer,
  parentChildren,
} from './member-home-model';

const session = (day: string, childId: string, status = 'scheduled') =>
  ({
    day,
    time: '9:00 AM',
    item: {
      session: { id: day, status },
      people: [{ id: childId, name: 'Andrea S', role: 'child' }],
    },
  }) as unknown as HomeSession;

describe('memberViewer', () => {
  it('follows the profile', () => {
    expect(memberViewer('educator')).toBe('tutor');
    expect(memberViewer('child')).toBe('student');
    expect(memberViewer('guardian')).toBe('parent');
  });
});

describe('parentChildren', () => {
  it('lists a parent’s children by first name', () => {
    const children = {
      items: [
        { ids: { id: 'c1' }, profile: { firstName: 'Andrea', displayName: 'Andrea S' } },
        { ids: { id: 'c2' }, profile: { firstName: ' ', displayName: 'Scott S' } },
      ],
    };
    expect(
      parentChildren({ kind: 'guardian', children } as unknown as UserProfileVM),
    ).toEqual([
      { id: 'c1', name: 'Andrea' },
      { id: 'c2', name: 'Scott S' },
    ]);
    expect(parentChildren({ kind: 'educator' } as UserProfileVM)).toEqual([]);
    expect(parentChildren(null)).toEqual([]);
  });
});

describe('childrenWithNextSession', () => {
  it('skips cancelled sessions and leaves a child with none empty', () => {
    const list = childrenWithNextSession(
      [
        { id: 'c1', name: 'Andrea' },
        { id: 'c2', name: 'Kayla' },
      ],
      [session('Today', 'c1', 'cancelled'), session('Tomorrow', 'c1')],
    );
    expect(list.map(({ next }) => next)).toEqual(['Tomorrow at 9:00 AM', null]);
  });
});

describe('memberShortcuts', () => {
  it('gives each role its own pages', () => {
    const ids = (viewer: Parameters<typeof memberShortcuts>[0]) =>
      memberShortcuts(viewer, 'i').map(({ id }) => id);
    expect(ids('parent')).toEqual(['book', 'billing', 'notifications', 'family']);
    expect(ids('tutor')).toEqual(['teaching', 'earnings', 'notifications', 'profile']);
    expect(ids('student')).toEqual(['notifications', 'profile']);
  });
});
