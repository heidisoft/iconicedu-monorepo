import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import { ChannelsTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channels-table';
import type { AdminChannelListRow as AdminChannelRow } from '@iconicedu/shared-types';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/channels',
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

const baseRow: AdminChannelRow = {
  id: 'channel-1',
  org_id: 'org-1',
  kind: 'channel',
  topic: 'General',
  icon_key: null,
  description: null,
  visibility: 'private',
  purpose: 'general',
  status: 'active',
  dm_key: null,
  posting_policy_kind: 'members-only',
  allow_threads: true,
  allow_reactions: true,
  primary_entity_kind: null,
  primary_entity_id: null,
  created_by_profile_id: null,
  created_at: '2025-01-01T00:00:00.000Z',
  archived_at: null,
  created_by: null,
  updated_at: '2025-01-01T00:00:00.000Z',
  updated_by: null,
  deleted_at: null,
  deleted_by: null,
  participantCount: 3,
  participantDetails: [],
};

describe('ChannelsTable', () => {
  it('renders channel rows', () => {
    render(<ChannelsTable rows={[baseRow]} orgSlug="iconic-academy" />);
    expect(screen.getByText('General')).toBeInTheDocument();
    // Type column, and the type and size under the title.
    expect(screen.getByRole('cell', { name: 'Channel' })).toBeInTheDocument();
    expect(screen.getByText('Channel · 3 members')).toBeInTheDocument();
  });

  it('shows Edit and puts the other row actions in the More menu', async () => {
    render(<ChannelsTable rows={[baseRow]} orgSlug="iconic-academy" />);
    expect(
      screen.queryByRole('columnheader', { name: 'Members' }),
    ).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Edit General' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Archive General' }),
    ).not.toBeInTheDocument();

    const more = screen.getByRole('button', { name: 'More actions for General' });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    expect(await screen.findByRole('menuitem', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('links class channels to class pages', () => {
    const learningSpaceRow: AdminChannelRow = {
      ...baseRow,
      id: 'channel-2',
      topic: 'Algebra',
      purpose: 'learning-space',
      primary_entity_kind: 'learning_space',
    };

    render(<ChannelsTable rows={[baseRow, learningSpaceRow]} orgSlug="iconic-academy" />);

    const generalLink = screen.getByRole('link', { name: 'General' });
    expect(generalLink).toHaveAttribute('href', '/iconic-academy/c/channel-1');

    const learningSpaceLink = screen.getByRole('link', { name: 'Algebra' });
    expect(learningSpaceLink).toHaveAttribute('href', '/iconic-academy/s/channel-2');
  });

  it('links direct and group messages to their details, not into the conversation', () => {
    render(
      <ChannelsTable
        rows={[{ ...baseRow, kind: 'group_dm', topic: 'Group message' }]}
        orgSlug="iconic-academy"
        view="group-dms"
      />,
    );
    expect(screen.getByRole('link', { name: 'Group message' })).toHaveAttribute(
      'href',
      '/iconic-academy/admin/channels/channel-1?from=group-dms',
    );
  });

  it('opens the editor remembering the list view it came from', () => {
    render(<ChannelsTable rows={[baseRow]} orgSlug="iconic-academy" view="group-dms" />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit General' }));

    expect(push).toHaveBeenCalledWith(
      '/iconic-academy/admin/channels/channel-1?from=group-dms',
    );
  });

  it('names direct and group messages after the people in them', () => {
    const person = (id: string, displayName: string) => ({
      id,
      displayName,
      kind: 'guardian' as const,
      avatarUrl: null,
      themeKey: null,
    });
    render(
      <ChannelsTable
        rows={[
          {
            ...baseRow,
            id: 'dm-1',
            kind: 'dm',
            topic: 'Direct message',
            participantCount: 2,
            participantDetails: [person('p1', 'Maya C'), person('p2', 'Leo M')],
          },
          {
            ...baseRow,
            id: 'gdm-1',
            kind: 'group_dm',
            topic: 'Group message',
            participantCount: 5,
            participantDetails: ['Ana', 'Ben', 'Cy', 'Di', 'Ed'].map((n) => person(n, n)),
          },
        ]}
        orgSlug="iconic-academy"
      />,
    );

    expect(screen.getByRole('link', { name: 'Maya C & Leo M' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ana, Ben, Cy +2' })).toBeInTheDocument();
    expect(screen.getByText('Direct message · 2 members')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Edit Maya C & Leo M' }),
    ).toBeInTheDocument();
  });

  it('lists a named channel’s members under its title', () => {
    render(
      <ChannelsTable
        rows={[
          {
            ...baseRow,
            status: 'archived',
            participantDetails: [
              {
                id: 'p1',
                displayName: 'Maya C',
                kind: 'child',
                avatarUrl: null,
                themeKey: null,
              },
            ],
            participantCount: 1,
          },
        ]}
        orgSlug="iconic-academy"
      />,
    );

    expect(screen.getByText('Channel · 1 member')).toBeInTheDocument();
    expect(screen.getByText('Maya C', { selector: 'span.truncate' })).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
  });

  it('hides the actions the caller may not take', () => {
    render(
      <ChannelsTable
        rows={[baseRow]}
        orgSlug="iconic-academy"
        actions={{ create: false, update: false, archive: false }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Edit General' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for General' })).toBeNull();
  });
});
