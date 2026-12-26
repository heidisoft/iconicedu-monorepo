import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DirectMessageContact, SidebarLeftDataVM } from '@iconicedu/shared-types';

import { SidebarLeft } from '@iconicedu/ui-web/components/sidebar/sidebar-left';
import type { WorkspaceNavigation } from '@iconicedu/ui-web/components/sidebar/workspace-menu';
import { SidebarProvider } from '@iconicedu/ui-web/ui/sidebar';

beforeAll(() => {
  // cmdk and the sidebar use browser APIs jsdom does not have.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

const person = (id: string, kind: string, displayName: string) => ({
  kind,
  ids: { id, accountId: `account-${id}`, orgId: 'org-1' },
  profile: { displayName, avatar: { source: 'seed', seed: id } },
  prefs: {},
  meta: {},
});

const space = (id: string, title: string, participants: unknown[]) => ({
  ids: { id: `space-${id}`, orgId: 'org-1' },
  basics: { title, subject: 'Maths', iconKey: null },
  participants,
  channels: {
    primaryChannel: {
      ids: { id, orgId: 'org-1' },
      basics: { iconKey: null },
      ui: {},
      collections: { readState: {}, participants },
    },
  },
});

function makeData(kind = 'staff') {
  const me = person('me', kind, 'Sam Me');
  return {
    navigation: {
      navMain: [{ title: 'Home', url: '/i', icon: 'home' }],
    },
    user: {
      profile: me,
      account: {
        id: 'account-me',
        orgId: 'org-1',
        contacts: { email: 'owner@example.invalid' },
      },
    },
    collections: {
      learningSpaces: [
        space('mine', 'Algebra', [me, person('kid-1', 'child', 'Tevin Carter')]),
        space('other', 'Geometry', [
          person('kid-2', 'child', 'Maya Ellis'),
          person('tutor-9', 'educator', 'Nora Quinn'),
        ]),
      ],
      directMessages: [
        {
          ids: { id: 'dm-1', orgId: 'org-1' },
          basics: { kind: 'dm', topic: 'Direct message' },
          collections: {
            readState: {},
            messages: { items: [] },
            participants: [me, person('parent-1', 'guardian', 'Priya Parent')],
          },
        },
      ],
      channels: [
        {
          ids: { id: 'support', orgId: 'org-1' },
          basics: { kind: 'channel', topic: 'Live Support', iconKey: 'life-buoy' },
          ui: {},
          collections: { readState: { unreadCount: 4 }, participants: [] },
        },
      ],
    },
  } as unknown as SidebarLeftDataVM;
}

const contacts: DirectMessageContact[] = [
  { id: 'parent-1', name: 'Priya Parent', kind: 'guardian' },
  { id: 'tutor-1', name: 'Theo Tutor', kind: 'educator' },
];

const ADMIN_AREAS: WorkspaceNavigation['adminAreas'] = [
  {
    title: 'Users',
    iconKey: 'users',
    url: '/i/admin/users',
  },
  {
    title: 'Settings',
    iconKey: 'settings',
    url: '/i/admin/settings/general',
    activePaths: ['/i/admin/settings'],
  },
  {
    title: 'System',
    iconKey: 'system',
    url: '/i/admin/activity',
    activePaths: ['/i/admin/activity', '/i/admin/settings/audit'],
  },
];

const WORKSPACES = [
  { id: 'org-1', name: 'ICONIC Academy', slug: 'i', url: '/i', isCurrent: true },
  {
    id: 'org-2',
    name: 'Second Campus',
    slug: 'second-campus',
    url: '/second-campus',
    isCurrent: false,
  },
];

const withWorkspaces = (data = makeData(), organizations = WORKSPACES) => ({
  ...data,
  organizations,
});

const openMenu = () =>
  userEvent.click(screen.getByRole('button', { name: /workspace menu/i }));

function setup({
  data = makeData(),
  activePath = '/i',
  ...overrides
}: Partial<WorkspaceNavigation> & {
  data?: SidebarLeftDataVM;
  activePath?: string;
} = {}) {
  const workspace = {
    adminAreas: ADMIN_AREAS,
    canFindClassrooms: true,
    directMessages: {
      loadContacts: vi.fn().mockResolvedValue(contacts),
      start: vi.fn().mockResolvedValue(undefined),
    },
    open: vi.fn(),
    ...overrides,
  };
  render(
    <SidebarProvider>
      <SidebarLeft data={data} activePath={activePath} workspace={workspace} />
    </SidebarProvider>,
  );
  return workspace;
}

const openMessages = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Search or start a message' }));

describe('sidebar settings, channels and search', () => {
  afterEach(() => window.localStorage.clear());

  it('links to every admin area from under the logo, without submenus', async () => {
    setup();
    expect(screen.queryByText('Administration')).toBeNull();
    await openMenu();
    const rows = await screen.findAllByRole('menuitem');
    expect(rows.map((row) => [row.textContent, row.getAttribute('href')])).toEqual([
      ['Users', '/i/admin/users'],
      ['Settings', '/i/admin/settings/general'],
      ['System', '/i/admin/activity'],
    ]);
    for (const row of rows) expect(row).not.toHaveAttribute('aria-haspopup');
  });

  it('lists workspaces, then creating one, then the admin areas', async () => {
    setup({ data: withWorkspaces(), createWorkspace: vi.fn() });
    await openMenu();
    const rows = await screen.findAllByRole('menuitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'IAICONIC Academy',
      'SCSecond Campus',
      'Create workspace',
      'Users',
      'Settings',
      'System',
    ]);
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(rows[1]).not.toHaveAttribute('aria-current');
  });

  it('lets a parent or tutor in two workspaces switch, with nothing to administer', async () => {
    setup({ data: withWorkspaces(makeData('guardian')), adminAreas: [] });
    await openMenu();
    expect(
      await screen.findByRole('menuitem', { name: /Second Campus/ }),
    ).toHaveAttribute('href', '/second-campus');
    expect(screen.queryByText('Administration')).toBeNull();
    expect(screen.queryByText('Create workspace')).toBeNull();
  });

  it('creates a workspace, suggesting its address from the name', async () => {
    const createWorkspace = vi.fn().mockResolvedValue(undefined);
    setup({ data: withWorkspaces(), createWorkspace });
    await openMenu();
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Create workspace' }),
    );
    await userEvent.type(await screen.findByLabelText('Name'), "Nora's  North Campus");
    expect(screen.getByLabelText('Web address')).toHaveValue('nora-s-north-campus');
    await userEvent.clear(screen.getByLabelText('Web address'));
    await userEvent.type(screen.getByLabelText('Web address'), 'North Campus');
    await userEvent.selectOptions(screen.getByLabelText('Timezone'), 'Australia/Sydney');
    await userEvent.selectOptions(screen.getByLabelText('Currency'), 'AUD');
    // Suggested from the owner's own address.
    expect(screen.getByLabelText('Contact email')).toHaveValue('owner@example.invalid');
    await userEvent.type(screen.getByLabelText(/^Phone/), '+61 2 5550 0000');
    await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "Nora's  North Campus",
      slug: 'north-campus',
      timezone: 'Australia/Sydney',
      currency: 'AUD',
      contactEmail: 'owner@example.invalid',
      contactPhone: '+61 2 5550 0000',
      websiteUrl: null,
      address: null,
    });
  });

  it('says what is missing beside each field, and goes to the first', async () => {
    const createWorkspace = vi.fn();
    setup({ data: withWorkspaces(), createWorkspace });
    await openMenu();
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Create workspace' }),
    );
    await userEvent.type(await screen.findByLabelText('Name'), 'North');
    await userEvent.clear(screen.getByLabelText('Contact email'));
    await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(screen.getByLabelText('Currency')).toHaveFocus();
    expect(screen.getByLabelText('Currency')).toHaveAccessibleDescription(
      'Choose a currency.',
    );
    expect(screen.getByLabelText('Contact email')).toHaveAccessibleDescription(
      'Enter a valid contact email.',
    );
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it('refuses a reserved address, and shows the reason the API gives', async () => {
    const createWorkspace = vi
      .fn()
      .mockRejectedValue(new Error('That address is already in use.'));
    setup({ data: withWorkspaces(), createWorkspace });
    await openMenu();
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Create workspace' }),
    );
    const submit = await screen.findByRole('button', { name: 'Create workspace' });
    await userEvent.selectOptions(screen.getByLabelText('Currency'), 'AUD');
    await userEvent.click(submit);
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(/Enter a name/);
    await userEvent.type(screen.getByLabelText('Name'), 'Pricing');
    await userEvent.click(submit);
    expect(screen.getByLabelText('Web address')).toHaveAccessibleDescription(/reserved/);
    expect(createWorkspace).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Name'), ' Hub');
    await userEvent.click(submit);
    expect(await screen.findByText('That address is already in use.')).toBeVisible();
    expect(submit).toBeEnabled();
  });

  it('marks only the closest area when one has pages inside another path', async () => {
    setup({ activePath: '/i/admin/settings/audit' });
    await openMenu();
    expect(await screen.findByRole('menuitem', { name: 'System' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('menuitem', { name: 'Settings' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('keeps a plain logo with one workspace and nothing to administer', () => {
    setup({
      data: withWorkspaces(makeData(), [{ ...WORKSPACES[0], name: 'North Campus' }]),
      adminAreas: [],
    });
    expect(screen.queryByRole('button', { name: /workspace menu/i })).toBeNull();
    expect(screen.getByText('North Campus')).toBeInTheDocument();
  });

  it('lists Live Support once, as a channel with its unread count', () => {
    setup({ activePath: '/i/c/support' });
    expect(screen.getByText('Channels')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Live Support/ });
    expect(link).toHaveAttribute('href', '/i/c/support');
    expect(link).toHaveTextContent('4');
  });

  it('searches people and starts a conversation', async () => {
    const workspace = setup();
    openMessages();
    // Someone already messaged is a conversation, not a new contact.
    expect(await screen.findByRole('option', { name: /Theo Tutor/ })).toBeInTheDocument();
    expect(screen.getAllByRole('option', { name: /Priya Parent/ })).toHaveLength(1);

    fireEvent.change(screen.getByPlaceholderText('Search people…'), {
      target: { value: 'tutor theo' },
    });
    expect(screen.queryByRole('option', { name: /Priya/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Theo Tutor/ }));
    expect(workspace.directMessages?.start).toHaveBeenCalledWith(contacts[1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens an existing conversation', async () => {
    const workspace = setup();
    openMessages();
    fireEvent.click(await screen.findByRole('option', { name: /Priya Parent/ }));
    expect(workspace.open).toHaveBeenCalledWith('/i/dm/dm-1');
    expect(workspace.directMessages?.start).not.toHaveBeenCalled();
  });

  it('shows why a conversation could not start and stays open', async () => {
    setup({
      directMessages: {
        loadContacts: vi.fn().mockResolvedValue(contacts),
        start: vi.fn().mockRejectedValue(new Error('Theo is no longer available.')),
      },
    });
    openMessages();
    fireEvent.click(await screen.findByRole('option', { name: /Theo Tutor/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Theo is no longer available.',
    );
  });

  it('lets people retry when the directory fails to load', async () => {
    const loadContacts = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(contacts);
    setup({ directMessages: { loadContacts, start: vi.fn() } });
    openMessages();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /Theo Tutor/ })).toBeInTheDocument();
  });

  it('offers a first conversation when there are none', () => {
    const data = makeData();
    data.collections.directMessages = [];
    setup({ data });
    expect(
      screen.getByRole('button', { name: 'Start a conversation' }),
    ).toBeInTheDocument();
  });

  it('says so when there is no one to message', async () => {
    const data = makeData();
    data.collections.directMessages = [];
    setup({
      data,
      directMessages: { loadContacts: vi.fn().mockResolvedValue([]), start: vi.fn() },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start a conversation' }));
    expect(
      await screen.findByText('There is no one to message yet.'),
    ).toBeInTheDocument();
  });

  it('lists staff their own classrooms and finds the others by student', () => {
    const workspace = setup();
    expect(screen.getByText('Algebra')).toBeInTheDocument();
    expect(screen.queryByText('Geometry')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Find a classroom' }));
    fireEvent.change(screen.getByPlaceholderText(/Search classrooms/), {
      target: { value: 'maya' },
    });
    expect(screen.queryByRole('option', { name: /Algebra/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Geometry.*with Nora Quinn/ }));
    expect(workspace.open).toHaveBeenCalledWith('/i/s/other');
  });

  it('offers the search when staff belong to no classroom', () => {
    const data = makeData();
    data.collections.learningSpaces = data.collections.learningSpaces.slice(1);
    setup({ data });
    fireEvent.click(screen.getByRole('button', { name: 'Search all classrooms' }));
    expect(screen.getByRole('option', { name: /Geometry/ })).toBeInTheDocument();
  });

  it('remembers other classrooms staff opened, in the sidebar and first in the search', () => {
    const recentLabel = () => screen.queryByText('Recently opened');
    const first = setup({ activePath: '/i/s/other' });
    expect(recentLabel()).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Geometry/ })).toHaveAttribute(
      'href',
      '/i/s/other',
    );
    cleanup();

    // Still there on another page; their own classroom is listed once, above it.
    setup({ activePath: '/i/s/mine' });
    expect(screen.getByRole('link', { name: /Geometry/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Algebra/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Find a classroom' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      expect.stringMatching(/^Algebra/),
      expect.stringMatching(/^Geometry/),
    ]);
    expect(first.open).not.toHaveBeenCalled();
    cleanup();

    // A classroom that is gone, and other people, show nothing.
    const data = makeData();
    data.collections.learningSpaces = data.collections.learningSpaces.slice(0, 1);
    setup({ data });
    expect(recentLabel()).toBeNull();
    cleanup();
    setup({ data: makeData('educator'), canFindClassrooms: false });
    expect(recentLabel()).toBeNull();
  });

  it('does not offer classroom search to others', () => {
    setup({ data: makeData('educator'), canFindClassrooms: false });
    expect(screen.queryByRole('button', { name: 'Find a classroom' })).toBeNull();
  });
});
