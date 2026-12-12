import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { clearAdminListPageCache } from '@iconicedu/web/components/admin/use-admin-list-page';
import type { UserProfileVM } from '@iconicedu/shared-types';

import { LearningSpacesDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-dashboard';
import type { AdminLearningSpaceRow } from '@iconicedu/web/lib/admin/learning-spaces';

vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/classrooms',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = () => undefined;
}
if (!Element.prototype.releasePointerCapture) {
  Element.prototype.releasePointerCapture = () => undefined;
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => undefined;
}

const makeRow = (overrides: Partial<AdminLearningSpaceRow>): AdminLearningSpaceRow => ({
  id: 'space-1',
  org_id: 'org-1',
  kind: 'small_group',
  status: 'active',
  title: 'Algebra Foundations',
  icon_key: 'book-open',
  subject: 'Math',
  description: null,
  created_at: '2025-01-01T00:00:00.000Z',
  created_by: null,
  updated_at: '2025-01-02T00:00:00.000Z',
  updated_by: null,
  archived_at: null,
  deleted_at: null,
  deleted_by: null,
  themeKey: 'teal',
  participantNames: ['Maya Johnson'],
  participantDetails: [{ id: 'profile-1', displayName: 'Maya Johnson', kind: 'child' }],
  primaryChannelId: 'channel-1',
  scheduleSummary: null,
  scheduleItems: null,
  updatedByDisplayName: 'Staff Admin',
  ...overrides,
});

const participantOptions: UserProfileVM[] = [
  {
    ids: { id: 'profile-1', orgId: 'org-1', accountId: 'account-1' },
    kind: 'child',
    profile: {
      displayName: 'Maya Johnson',
      firstName: 'Maya',
      lastName: 'Johnson',
      avatar: { source: 'seed', url: null },
    },
    prefs: {},
    meta: {
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    joinedDate: '2026-01-01T00:00:00.000Z',
  } as UserProfileVM,
  {
    ids: { id: 'profile-2', orgId: 'org-1', accountId: 'account-2' },
    kind: 'child',
    profile: {
      displayName: 'Leo Carter',
      firstName: 'Leo',
      lastName: 'Carter',
      avatar: { source: 'seed', url: null },
    },
    prefs: {},
    meta: {
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    joinedDate: '2026-01-01T00:00:00.000Z',
  } as UserProfileVM,
];

const allRows = [
  makeRow({
    id: 'space-1',
    title: 'Algebra Foundations',
    participantDetails: [{ id: 'profile-1', displayName: 'Maya Johnson', kind: 'child' }],
  }),
  makeRow({
    id: 'space-2',
    title: 'Creative Writing',
    subject: 'English',
    participantDetails: [{ id: 'profile-2', displayName: 'Leo Carter', kind: 'child' }],
  }),
];

function makeListResponse(rows: AdminLearningSpaceRow[]) {
  return {
    ok: true,
    json: async () => ({ success: true, rows, total: rows.length, pageCount: 1 }),
  } as Response;
}

describe('LearningSpacesDashboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearAdminListPageCache();
  });

  it('renders rows from the list API', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/admin/spaces/list'))
        return Promise.resolve(makeListResponse(allRows));
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: participantOptions }),
      } as Response);
    });

    render(<LearningSpacesDashboard orgSlug="iconic-academy" />);

    await waitFor(() => {
      expect(screen.getByText('Algebra Foundations')).toBeInTheDocument();
      expect(screen.getByText('Creative Writing')).toBeInTheDocument();
    });
  });

  it('filters rows via the participant combobox by re-fetching with participantId', async () => {
    const leoRow = allRows.filter((r) => r.id === 'space-2');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const urlStr = String(url);
      if (urlStr.includes('/api/admin/spaces/list')) {
        const parsed = new URL(urlStr, 'http://localhost');
        const participantId = parsed.searchParams.get('participantId');
        return Promise.resolve(
          makeListResponse(participantId === 'profile-2' ? leoRow : allRows),
        );
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: participantOptions }),
      } as Response);
    });

    const user = userEvent.setup();
    render(<LearningSpacesDashboard orgSlug="iconic-academy" />);

    await waitFor(() => {
      expect(screen.getByText('Algebra Foundations')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(
      await screen.findByRole('combobox', { name: 'Filter by participant' }),
    );
    await user.type(screen.getByPlaceholderText('Search participants...'), 'leo');
    await user.click(await screen.findByRole('option', { name: 'Leo Carter' }));

    await waitFor(() => {
      const listUrl = fetchMock.mock.calls
        .map((c) => String(c[0]))
        .find((u) => u.includes('participantId=profile-2'));
      expect(listUrl).toBeDefined();
    });
  });

  it('opens a status view with that status fixed in the list request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/admin/spaces/list'))
        return Promise.resolve(makeListResponse([]));
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: participantOptions }),
      } as Response);
    });

    render(<LearningSpacesDashboard orgSlug="iconic-academy" view="paused" />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Paused classrooms' }),
    ).toBeInTheDocument();
    // "Add new" opens the editor remembering this view.
    expect(screen.getByRole('link', { name: /add new/i })).toHaveAttribute(
      'href',
      '/iconic-academy/admin/classrooms/new?from=paused',
    );
    await waitFor(() => {
      const listCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .find((url) => url.includes('/api/admin/spaces/list'));
      expect(new URL(listCall!, 'http://localhost').searchParams.get('status')).toBe(
        'paused',
      );
    });
  });

  it('hides Add new from people who may not create classrooms', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/admin/spaces/list'))
        return Promise.resolve(makeListResponse([]));
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: participantOptions }),
      } as Response);
    });

    render(
      <LearningSpacesDashboard
        orgSlug="iconic-academy"
        actions={{ create: false, update: true, archive: true, schedule: true }}
      />,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Classrooms' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /add new/i })).toBeNull();
  });

  it('shows placeholder rows under a loading bar until the first page arrives', async () => {
    let answer!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      String(url).includes('/api/admin/spaces/list')
        ? new Promise<Response>((resolve) => (answer = resolve))
        : Promise.resolve({ ok: true, json: async () => ({ data: [] }) } as Response),
    );

    render(<LearningSpacesDashboard orgSlug="iconic-academy" />);

    expect(
      await screen.findByRole('status', { name: 'Loading classrooms' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();

    answer(makeListResponse(allRows));

    expect(await screen.findByText('Algebra Foundations')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading classrooms' })).toBeNull();
  });
});
