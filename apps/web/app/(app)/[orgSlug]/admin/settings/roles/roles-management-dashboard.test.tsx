import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_ROLE_PERMISSIONS,
  ORG_PERMISSION_KEYS,
  type OrgRoleMemberVM,
  type OrgRolesOverviewResponse,
} from '@iconicedu/shared-types';

import { RolesManagementDashboard } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/roles/roles-management-dashboard';

const api = {
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
};

vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => api,
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

const ORG_ID = 'org-1';

function person(
  accountId: string,
  displayName: string,
  roles: OrgRoleMemberVM['roles'],
  extra: Partial<OrgRoleMemberVM> = {},
): OrgRoleMemberVM {
  return {
    accountId,
    displayName,
    email: `${accountId}@example.test`,
    profileKind: roles[0] ?? null,
    roles,
    isPrimaryOwner: false,
    customRoleId: null,
    permissions: [],
    ...extra,
  };
}

function overview(viewer: Partial<OrgRolesOverviewResponse['viewer']> = {}) {
  return {
    members: [
      person('owner', 'Olive Owner', ['owner'], {
        isPrimaryOwner: true,
        permissions: ['users.view', 'billing.view'],
      }),
      person('staff', 'Sam Staff', ['staff'], {
        permissions: [...BUILTIN_ROLE_PERMISSIONS.staff],
      }),
      person('parent', 'Pat Parent', ['guardian']),
    ],
    customRoles: [],
    builtinRoles: [
      {
        roleKey: 'admin' as const,
        permissions: [...BUILTIN_ROLE_PERMISSIONS.admin],
        customized: false,
      },
      {
        roleKey: 'staff' as const,
        permissions: [...BUILTIN_ROLE_PERMISSIONS.staff],
        customized: false,
      },
    ],
    primaryOwnerAccountId: 'owner',
    viewer: {
      accountId: 'admin',
      canManageOwners: false,
      canManageAdmins: false,
      canEditBuiltinRoles: false,
      canChangeBilling: false,
      ...viewer,
    },
  } satisfies OrgRolesOverviewResponse;
}

describe('RolesManagementDashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
    api.get.mockResolvedValue(overview());
    api.put.mockResolvedValue({ status: 'changed' });
    api.post.mockResolvedValue({});
  });

  it('lists the people who run the organization first, and finds anyone', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    const table = await screen.findByRole('table', { name: 'People and their roles' });
    expect(api.get).toHaveBeenCalledWith('/org-roles/org-1', {}, { cache: 'no-store' });
    expect(within(table).getByText('Olive Owner')).toBeInTheDocument();
    expect(within(table).getByText('Primary owner')).toBeInTheDocument();
    expect(within(table).getByText('Sam Staff')).toBeInTheDocument();
    expect(within(table).queryByText('Pat Parent')).not.toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Search by name or email'), 'olive');
    await waitFor(() =>
      expect(within(table).queryByText('Sam Staff')).not.toBeInTheDocument(),
    );
  });

  it('locks roles the viewer may not change and saves the ones they may', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(
      await screen.findByRole('button', { name: 'Manage roles for Sam Staff' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('switch', { name: 'Admin' })).toBeDisabled();
    expect(
      within(dialog).getByText('Only owners can add or remove admins.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Staff permissions')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('switch', { name: 'Tutor' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith(
        '/org-roles/org-1/members/staff/roles/educator',
        {},
      ),
    );
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('warns before the last staff role goes from someone who looks after families', async () => {
    const leftover = {
      families: [{ familyId: 'f1' }],
      classrooms: [],
      away: [],
      canAssign: true,
    };
    api.get.mockImplementation(async (path: string) =>
      path === '/staff-assignments/person' ? leftover : overview(),
    );
    api.delete.mockResolvedValue({ status: 'changed' });
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(
      await screen.findByRole('button', { name: 'Manage roles for Sam Staff' }),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('switch', { name: 'Staff' }));
    const warning = await screen.findByRole('alertdialog');
    expect(warning).toHaveTextContent('They look after 1 family');
    expect(
      within(warning).getByRole('link', { name: 'Hand over first' }),
    ).toHaveAttribute('href', '/i/admin/users/staff?tab=assignments');
    expect(api.delete).not.toHaveBeenCalled();
    await user.click(
      within(warning).getByRole('button', { name: 'Remove without handing over' }),
    );
    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith(
        '/org-roles/org-1/members/staff/roles/staff',
      ),
    );
  });

  it('keeps the primary owner an owner and offers the transfer to the primary owner', async () => {
    api.get.mockResolvedValue({
      ...overview({ accountId: 'owner', canManageOwners: true, canManageAdmins: true }),
      members: [
        ...overview().members,
        person('owner-2', 'Quinn Owner', ['owner'], { permissions: ['users.view'] }),
      ],
    });
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(
      await screen.findByRole('button', { name: 'Manage roles for Olive Owner' }),
    );
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('switch', { name: 'Owner' })).toBeDisabled();
    await user.keyboard('{Escape}');

    await user.click(
      screen.getByRole('button', { name: 'Manage roles for Quinn Owner' }),
    );
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Make primary owner' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Make primary owner' }));
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/org-roles/org-1/primary-owner', {
        accountId: 'owner-2',
      }),
    );
  });

  it('shows one grid and creates a custom role started from Staff', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    expect(
      within(table).getByRole('columnheader', { name: /Owner/ }),
    ).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: /Tutor/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Coordinator');
    await user.click(within(dialog).getByRole('radio', { name: 'Staff' }));
    expect(
      within(dialog).getByRole('checkbox', { name: /Change schedules/ }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: /View assessments/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create role' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/org-roles/org-1/custom-roles', {
        name: 'Coordinator',
        description: null,
        // Saved in catalogue order.
        permissions: ORG_PERMISSION_KEYS.filter((key) =>
          [...BUILTIN_ROLE_PERMISSIONS.staff, 'assessments.view'].includes(key),
        ),
      }),
    );
  });

  it('starts a role from the standard Moderator set', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    await user.click(screen.getByRole('button', { name: 'New role' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Moderator' }));
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Moderator');
    // Choosing something else takes the ready-made name away again.
    await user.click(within(dialog).getByRole('radio', { name: 'Nothing' }));
    expect(within(dialog).getByLabelText('Name')).toHaveValue('');
    await user.click(within(dialog).getByRole('radio', { name: 'Moderator' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create role' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/org-roles/org-1/custom-roles', {
        name: 'Moderator',
        description: 'Handles reported messages and runs the community channels.',
        permissions: ['messages.moderate', 'community.moderate'],
      }),
    );
  });

  it('groups roles under Users, hosting under Classrooms and the logs together', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => row.textContent ?? '');
    const at = (text: string) => rows.findIndex((row) => row.startsWith(text));
    const between = (row: string, section: string, next: string) =>
      at(row) > at(section) && at(row) < at(next);
    expect(between('Roles & permissions', 'Users & families', 'Classrooms')).toBe(true);
    expect(between('Host live sessions', 'Classrooms', 'Channels')).toBe(true);
    expect(between('View reports', 'Reports', 'Billing')).toBe(true);
    expect(between('Finance report', 'Reports', 'Billing')).toBe(true);
    expect(between('Audit log', 'Activity & audit', 'Reports')).toBe(true);
    expect(between('Job activity', 'Activity & audit', 'Reports')).toBe(true);
  });

  it('saves a custom role as you tick and keeps owner-only cells locked', async () => {
    const role = {
      id: 'role-1',
      name: 'Coordinator',
      description: 'Runs classrooms.',
      permissions: ['classrooms.view'],
      memberCount: 2,
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies OrgRolesOverviewResponse['customRoles'][number];
    api.get.mockResolvedValue({ ...overview(), customRoles: [role] });
    api.patch.mockResolvedValue({});
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    expect(within(table).getByText('2 members')).toBeInTheDocument();
    expect(
      within(table).getByRole('checkbox', { name: /Roles.*for Coordinator/ }),
    ).toBeDisabled();
    expect(
      within(table).queryByRole('checkbox', { name: /Billing.*for Coordinator/ }),
    ).toBeNull();

    await user.click(
      within(table).getByRole('checkbox', { name: /View assessments for Coordinator/ }),
    );
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/org-roles/org-1/custom-roles/role-1', {
        name: 'Coordinator',
        description: 'Runs classrooms.',
        permissions: ['classrooms.view', 'assessments.view'],
      }),
    );
  });

  it('lets only owners tick billing on a role', async () => {
    const role = {
      id: 'role-1',
      name: 'Finance',
      description: null,
      permissions: ['billing.view'],
      memberCount: 1,
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies OrgRolesOverviewResponse['customRoles'][number];
    api.get.mockResolvedValue({ ...overview(), customRoles: [role] });
    api.patch.mockResolvedValue({});
    const user = userEvent.setup();
    const { unmount } = render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    let table = screen.getByRole('table', { name: 'Role permissions' });
    // Not an owner: billing shows as fixed marks, not checkboxes.
    expect(
      within(table).queryByRole('checkbox', { name: 'Refunds for Finance' }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New role' }));
    expect(
      await screen.findByText('Only owners can change billing permissions.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /^Refunds/ })).toBeDisabled();
    unmount();

    api.get.mockResolvedValue({
      ...overview({ canChangeBilling: true }),
      customRoles: [role],
    });
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    table = screen.getByRole('table', { name: 'Role permissions' });
    await user.click(
      within(table).getByRole('checkbox', { name: 'Refunds for Finance' }),
    );
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/org-roles/org-1/custom-roles/role-1', {
        name: 'Finance',
        description: null,
        permissions: ['billing.view', 'billing.refund'],
      }),
    );
  });

  it('lets a role manager tick reports, but leaves the finance report to owners', async () => {
    const role = {
      id: 'role-1',
      name: 'Coordinator',
      description: null,
      permissions: ['classrooms.view'],
      memberCount: 1,
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies OrgRolesOverviewResponse['customRoles'][number];
    api.get.mockResolvedValue({ ...overview(), customRoles: [role] });
    api.patch.mockResolvedValue({});
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    expect(
      within(table).queryByRole('checkbox', { name: 'Finance report for Coordinator' }),
    ).toBeNull();
    await user.click(
      within(table).getByRole('checkbox', { name: 'Tutors report for Coordinator' }),
    );
    // Any report also opens the Reports area.
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/org-roles/org-1/custom-roles/role-1', {
        name: 'Coordinator',
        description: null,
        permissions: ['classrooms.view', 'reports.view', 'reports.tutors'],
      }),
    );
  });

  it('ticks view with a classroom action on a custom role', async () => {
    const role = {
      id: 'role-1',
      name: 'Scheduler',
      description: null,
      permissions: [],
      memberCount: 0,
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies OrgRolesOverviewResponse['customRoles'][number];
    api.get.mockResolvedValue({ ...overview(), customRoles: [role] });
    api.patch.mockResolvedValue({});
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    expect(within(table).getByText('Classrooms')).toBeInTheDocument();
    await user.click(
      within(table).getByRole('checkbox', { name: 'Change schedules for Scheduler' }),
    );
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/org-roles/org-1/custom-roles/role-1', {
        name: 'Scheduler',
        description: null,
        permissions: ['classrooms.view', 'classrooms.schedule'],
      }),
    );
  });

  it('shows Admin and Staff as fixed to anyone but owners', async () => {
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });
    expect(
      within(table).queryByRole('checkbox', { name: 'Change schedules for Staff' }),
    ).toBeNull();
  });

  it('lets owners change what Staff can do and reset it', async () => {
    api.get.mockResolvedValue({
      ...overview({ canEditBuiltinRoles: true }),
      builtinRoles: [
        {
          roleKey: 'admin',
          permissions: [...BUILTIN_ROLE_PERMISSIONS.admin],
          customized: false,
        },
        {
          roleKey: 'staff',
          permissions: ['users.view', 'classrooms.view', 'classrooms.schedule'],
          customized: true,
        },
      ],
    });
    api.delete.mockResolvedValue({});
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const table = screen.getByRole('table', { name: 'Role permissions' });

    await user.click(
      within(table).getByRole('checkbox', { name: 'View classrooms for Staff' }),
    );
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/org-roles/org-1/builtin-roles/staff', {
        permissions: ['users.view'],
      }),
    );

    await user.click(within(table).getByRole('button', { name: /Staff/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset to default' }));
    await waitFor(() =>
      expect(api.delete).toHaveBeenCalledWith('/org-roles/org-1/builtin-roles/staff'),
    );
  });

  it('puts the tick back when the save fails', async () => {
    const role = {
      id: 'role-1',
      name: 'Coordinator',
      description: null,
      permissions: [],
      memberCount: 0,
      updatedAt: '2026-12-01T00:00:00Z',
    } satisfies OrgRolesOverviewResponse['customRoles'][number];
    api.get.mockResolvedValue({ ...overview(), customRoles: [role] });
    api.patch.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);

    await user.click(await screen.findByRole('tab', { name: 'Roles' }));
    const box = screen.getByRole('checkbox', {
      name: /View assessments for Coordinator/,
    });
    await user.click(box);
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    await waitFor(() => expect(box).not.toBeChecked());
    expect(box).toBeEnabled();
  });

  it('explains when the viewer may not manage roles', async () => {
    const { ApiHttpError } = await import('@iconicedu/web/lib/api/http-client');
    api.get.mockRejectedValue(
      new ApiHttpError(403, 'Roles & permissions permission required'),
    );
    render(<RolesManagementDashboard orgId={ORG_ID} orgSlug="i" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You need the Roles & permissions permission to manage roles.',
    );
  });
});
