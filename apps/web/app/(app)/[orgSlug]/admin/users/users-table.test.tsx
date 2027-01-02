/* @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { UsersTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/users-table';
import type { AdminUserRow } from '@iconicedu/web/lib/admin/users';

vi.mock('next/navigation', () => ({
  useParams: () => ({ orgSlug: 'iconic-academy' }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const { apiPost, apiDelete } = vi.hoisted(() => ({
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ post: apiPost, delete: apiDelete }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/admin/users/invite-dialog', () => ({
  InviteUserDialog: () => <div>Invite user</div>,
}));

vi.mock('@iconicedu/ui-web/components/shared/avatar-with-status', () => ({
  AvatarWithStatus: ({ name }: { name: string }) => <div>{name}</div>,
  getAvatarRoleLabel: (kind: string | null | undefined) => kind ?? null,
  getAvatarLocationLabel: () => null,
}));

vi.mock('@iconicedu/web/components/admin/tutor-teams-editor', () => ({
  TutorTeamsEditor: ({ tutorProfileId }: { tutorProfileId: string }) => (
    <div>Teams of {tutorProfileId}</div>
  ),
}));

function buildRow(
  overrides: Partial<AdminUserRow> & Pick<AdminUserRow, 'id' | 'updatedAt'>,
): AdminUserRow {
  return {
    id: overrides.id,
    orgId: 'org-1',
    email: `${overrides.id}@example.com`,
    phone: null,
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt,
    lastSeenAt: overrides.lastSeenAt ?? null,
    profileId: `${overrides.id}-profile`,
    displayName: overrides.displayName ?? overrides.id,
    firstName: overrides.firstName ?? null,
    lastName: overrides.lastName ?? null,
    profileKind: overrides.profileKind ?? 'staff',
    avatarUrl: null,
    avatarSource: 'seed',
    themeKey: 'teal',
    countryName: 'United States',
    timezone: 'America/New_York',
    primaryRole: null,
    roleStatus: null,
    linkedChildAccountIds: [],
    linkedGuardianAccountIds: [],
  };
}

describe('UsersTable', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
  });

  it('opens a preset view with its role fixed and its own saved filters', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, rows: [], total: 0, pageCount: 1 }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<UsersTable orgSlug="i" view="tutors" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Tutors' })).toBeVisible();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/admin/users/list?orgSlug=i&page=1&role=educator',
        { signal: expect.any(AbortSignal) },
      ),
    );
    // The view's role is fixed, so there is nothing to clear yet.
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
    await waitFor(() =>
      expect(window.sessionStorage.getItem('admin-list:users:i:tutors')).not.toBeNull(),
    );
    expect(window.sessionStorage.getItem('admin-list:users:i')).toBeNull();
  });

  it('lists people waiting to activate their invite', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, rows: [], total: 0, pageCount: 1 }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<UsersTable orgSlug="i" view="pending" />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Pending activation' }),
    ).toBeVisible();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/admin/users/list?orgSlug=i&page=1&status=invited',
        { signal: expect.any(AbortSignal) },
      ),
    );
  });

  it('restores the page, search, filters, and sort after a refresh', async () => {
    window.sessionStorage.setItem(
      'admin-list:users:i',
      JSON.stringify({
        pageIndex: 2,
        search: 'Tutor',
        statusFilter: 'active',
        roleFilter: 'educator',
        sortBy: 'created',
      }),
    );
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, rows: [], total: 80, pageCount: 4 }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<UsersTable orgSlug="i" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/admin/users/list?orgSlug=i&page=2&search=Tutor&status=active&role=educator&sortBy=created',
      { signal: expect.any(AbortSignal) },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    // Past the first page the toolbar says which page this is.
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((el) => el.textContent === 'Page 3 of 4'),
      ).toBe(true),
    );
    unmount();
    render(<UsersTable orgSlug="i" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/admin/users/list?orgSlug=i&page=3&search=Tutor&status=active&role=educator&sortBy=created',
      { signal: expect.any(AbortSignal) },
    );
    fireEvent.change(screen.getByDisplayValue('Tutor'), { target: { value: 'New' } });
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/admin/users/list?orgSlug=i&page=1&search=New&status=active&role=educator&sortBy=created',
        { signal: expect.any(AbortSignal) },
      ),
    );
    const clearFilters = screen.getByRole('button', { name: 'Clear filters' });
    fireEvent.click(clearFilters);
    expect(clearFilters).toBeDisabled();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/admin/users/list?orgSlug=i&page=1',
        {
          signal: expect.any(AbortSignal),
        },
      ),
    );
    expect(JSON.parse(window.sessionStorage.getItem('admin-list:users:i')!)).toEqual({
      search: '',
      pageIndex: 1,
      statusFilter: 'all',
      roleFilter: 'all',
      sortBy: 'recently_active',
    });
  });

  it('renders user names as text without opening a profile preview', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/admin/users/list?')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            rows: [
              buildRow({
                id: 'newer-seen-user',
                displayName: 'Newer Seen User',
                updatedAt: '2026-01-05T00:00:00.000Z',
                lastSeenAt: '2026-01-15T00:00:00.000Z',
              }),
              buildRow({
                id: 'older-user',
                displayName: 'Older User',
                updatedAt: '2026-01-10T00:00:00.000Z',
                lastSeenAt: '2026-01-01T00:00:00.000Z',
              }),
            ],
            total: 2,
            pageCount: 1,
          }),
        };
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<UsersTable orgSlug="i" />);

    expect(await screen.findAllByText('Newer Seen User')).toHaveLength(2);
    expect(screen.getAllByText('Older User')).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: 'Newer Seen User' }),
    ).not.toBeInTheDocument();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/users/list?orgSlug=i&page=1', {
      signal: expect.any(AbortSignal),
    });
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('profile-preview')),
    ).toBe(false);
  });

  it('renders the server-provided first page without fetching it again', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <UsersTable
        orgSlug="i"
        initialPage={{
          rows: [
            buildRow({
              id: 'ssr-user',
              displayName: 'SSR User',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
          ],
          total: 1,
          pageCount: 1,
        }}
      />,
    );

    expect(screen.getAllByText('SSR User').length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps edit inline and moves delete and other actions into a menu', async () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <UsersTable
        orgId="org-1"
        orgSlug="i"
        initialPage={{
          rows: [
            buildRow({
              id: 'invited-user',
              displayName: 'Invited User',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
          ].map((row) => ({ ...row, status: 'invited' })),
          total: 1,
          pageCount: 1,
        }}
      />,
    );

    expect(screen.getByText('Invite user')).toBeInTheDocument();
    const edit = screen.getByRole('button', { name: 'Edit Invited User' });
    expect(screen.queryByRole('button', { name: 'Delete Invited User' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Send message to Invited User' }),
    ).not.toBeInTheDocument();

    const more = screen.getByRole('button', { name: 'More actions for Invited User' });
    expect(edit.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    expect(
      await screen.findByRole('menuitem', { name: 'Send message' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Resend invite' })).toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Generate login link' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem').at(-1)).toHaveTextContent('Delete');
  });

  it('resends an invite and generates a login link through apps/api', async () => {
    vi.stubGlobal('fetch', vi.fn());
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
    apiPost.mockResolvedValue({ email: 'x', inviteUrl: 'https://link', emailSent: true });
    render(
      <UsersTable
        orgId="org-1"
        orgSlug="i"
        initialPage={{
          rows: [
            buildRow({
              id: 'invited-user',
              displayName: 'Invited User',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
          ].map((row) => ({ ...row, status: 'invited' })),
          total: 1,
          pageCount: 1,
        }}
      />,
    );
    const more = screen.getByRole('button', { name: 'More actions for Invited User' });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Generate login link' }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith(
        '/admin/users/org-1/accounts/invited-user/invite',
        expect.objectContaining({
          profileKind: 'staff',
          mode: 'link',
          linkType: 'magiclink',
          intent: 'login',
          redirectBaseUrl: window.location.origin,
        }),
      ),
    );
  });

  it('hides invite and delete from a role that may only view people', async () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <UsersTable
        orgSlug="i"
        actions={{ invite: false, update: false, remove: false }}
        initialPage={{
          rows: [
            buildRow({
              id: 'invited-user',
              displayName: 'Invited User',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
          ].map((row) => ({ ...row, status: 'invited' })),
          total: 1,
          pageCount: 1,
        }}
      />,
    );

    expect(screen.queryByText('Invite user')).toBeNull();
    const more = screen.getByRole('button', { name: 'More actions for Invited User' });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    expect(
      await screen.findByRole('menuitem', { name: 'Send message' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Resend invite' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Generate login link' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
  });

  it('opens a tutor’s teams from the menu when dedicated staff is on', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const rows = (staffEnabled: boolean) => (
      <UsersTable
        orgSlug="i"
        view="tutors"
        staffEnabled={staffEnabled}
        initialPage={{
          rows: [
            buildRow({
              id: 'tara',
              displayName: 'Tara Tutor',
              profileKind: 'educator',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
            buildRow({
              id: 'sid',
              displayName: 'Sid Staff',
              updatedAt: '2026-01-01T00:00:00.000Z',
            }),
          ],
          total: 2,
          pageCount: 1,
        }}
      />
    );
    const openMenu = async (name: string) => {
      const more = screen.getByRole('button', { name: `More actions for ${name}` });
      more.focus();
      fireEvent.keyDown(more, { key: 'Enter' });
      await screen.findByRole('menuitem', { name: 'Send message' });
    };

    const { rerender } = render(rows(false));
    await openMenu('Tara Tutor');
    expect(screen.queryByRole('menuitem', { name: 'Teams' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    rerender(rows(true));
    await openMenu('Sid Staff');
    // Only tutors have home teams.
    expect(screen.queryByRole('menuitem', { name: 'Teams' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    await openMenu('Tara Tutor');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Teams' }));
    expect(await screen.findByText('Teams of tara-profile')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Teams' })).toHaveTextContent('Tara Tutor');
  });

  it('lets an admin clear a remembered page even with no filters set', async () => {
    window.sessionStorage.setItem('admin-list:users:i', JSON.stringify({ pageIndex: 3 }));
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, rows: [], total: 80, pageCount: 4 }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<UsersTable orgSlug="i" />);
    await waitFor(() =>
      expect(
        screen.getAllByRole('status').some((el) => el.textContent === 'Page 3 of 4'),
      ).toBe(true),
    );
    const clear = screen.getByRole('button', { name: 'Clear filters' });
    expect(clear).toBeEnabled();
    fireEvent.click(clear);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenLastCalledWith(
        '/api/admin/users/list?orgSlug=i&page=1',
        {
          signal: expect.any(AbortSignal),
        },
      ),
    );
    expect(clear).toBeDisabled();
  });
});
