import React from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    user: { profile: me, account: { id: 'account-me', orgId: 'org-1', contacts: {} } },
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

function setup({
  data = makeData(),
  activePath = '/i',
  ...overrides
}: Partial<WorkspaceNavigation> & {
  data?: SidebarLeftDataVM;
  activePath?: string;
} = {}) {
  const workspace = {
    settingsGroups: [
      {
        label: 'Organization settings',
        items: [{ id: 'general', label: 'General', href: '/i/admin/settings/general' }],
      },
    ],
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
  it('opens Settings from the logo', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: /settings menu/i }));
    expect(await screen.findByRole('menuitem', { name: 'General' })).toHaveAttribute(
      'href',
      '/i/admin/settings/general',
    );
  });

  it('keeps a plain logo for people without settings', () => {
    setup({ settingsGroups: [] });
    expect(screen.queryByRole('button', { name: /settings menu/i })).toBeNull();
    expect(screen.getByText('ICONIC Academy')).toBeInTheDocument();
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

  it('does not offer classroom search to others', () => {
    setup({ data: makeData('educator'), canFindClassrooms: false });
    expect(screen.queryByRole('button', { name: 'Find a classroom' })).toBeNull();
  });
});
