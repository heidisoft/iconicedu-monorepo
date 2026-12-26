import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const supabase = {
  from: vi.fn(() => {
    throw new Error('The page reads no tables (ADR-038 4f)');
  }),
};

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: () => {
    throw new Error('NEXT_REDIRECT');
  },
}));
vi.mock('@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth', () => ({
  getDashboardAccountContext: vi.fn(async () => ({
    supabase,
    account: { id: 'account-1', org_id: 'org-1' },
  })),
  getDashboardProfileContext: vi.fn(async () => ({
    profileResponse: { data: { id: 'profile-1', timezone: 'Asia/Colombo' } },
    currentUserProfile: null,
  })),
}));
vi.mock('@iconicedu/web/lib/admin/org-access.server', () => ({
  getClassroomActions: vi.fn(async () => ({ create: true })),
}));
vi.mock('@iconicedu/web/lib/admin/classroom-defaults.server', () => ({
  loadClassroomDefaults: vi.fn(async () => null),
}));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: vi.fn(async () => ({ id: 'org-1', slug: 'iconic-academy' })),
}));
vi.mock('@iconicedu/web/lib/admin/participants', () => ({
  getActiveParticipantProfiles: vi.fn(async () => []),
}));
vi.mock('@iconicedu/web/lib/api/subject-catalog', () => ({
  getSubjectOptionsOrDefaults: vi.fn(async () => []),
}));
vi.mock(
  '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-space-form',
  () => ({
    LearningSpaceForm: function LearningSpaceForm() {
      return null;
    },
  }),
);
vi.mock('@iconicedu/web/components/admin/admin-page-layout', () => ({
  AdminPageHeading: () => null,
  AdminPageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@iconicedu/web/components/admin/admin-area-menu', () => ({
  AdminAreaMenu: () => null,
}));

import NewClassroomPage from './page';

function findByName(node: ReactNode, name: string): ReactElement | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByName(child, name);
      if (found) return found;
    }
    return null;
  }
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (typeof element.type === 'function' && element.type.name === name) return element;
  return findByName(element.props?.children, name);
}

describe('new classroom page', () => {
  it('starts schedules in the person’s own timezone, read through apps/api', async () => {
    const page = await NewClassroomPage({
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
      searchParams: Promise.resolve({}),
    });

    const form = findByName(page, 'LearningSpaceForm');
    expect(form?.props).toMatchObject({ defaultScheduleTimezone: 'Asia/Colombo' });
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
