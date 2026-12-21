import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SupportRequestDetailVM, SupportRequestVM } from '@iconicedu/shared-types';
import { SupportQueue } from './support-queue';

const { get, post, patch } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post, patch }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const person = (id: string, name: string) => ({
  profileId: id,
  displayName: name,
  avatarUrl: null,
});
const request: SupportRequestVM = {
  id: 'r1',
  channelId: 'support',
  threadRootMessageId: 'm1',
  threadId: 't1',
  status: 'new',
  category: 'billing',
  priority: 'normal',
  requester: person('mum', 'Mia Mum'),
  assignee: null,
  snippet: 'My invoice is wrong',
  createdAt: new Date().toISOString(),
  firstResponseAt: null,
  lastRequesterMessageAt: null,
  lastStaffMessageAt: null,
  resolvedAt: null,
  continuedFromRequestId: null,
  following: false,
};
const detail: SupportRequestDetailVM = {
  ...request,
  events: [],
  notes: [],
  followers: [],
};
const counts = { unassigned: 1, mine: 0, open: 1, waiting: 0, resolved: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  get.mockImplementation(async (path: string) => {
    if (path === '/support/requests') return { requests: [request], counts };
    if (path === '/support/staff') {
      return [
        { ...person('me', 'Sam Staff'), confidential: false },
        { ...person('owner', 'Olive Owner'), confidential: true },
      ];
    }
    return detail;
  });
});

function renderQueue() {
  render(<SupportQueue orgId="org" orgSlug="acme" meProfileId="me" />);
}

it('lists the unassigned queue with counts', async () => {
  renderQueue();
  expect(await screen.findByText('My invoice is wrong')).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/support/requests', {
    orgId: 'org',
    view: 'unassigned',
  });
  expect(screen.getByRole('tab', { name: /Unassigned 1/ })).toBeTruthy();
  expect(screen.getByText('Not answered')).toBeTruthy();
});

it('offers My families only to someone who has some', async () => {
  renderQueue();
  await screen.findByText('My invoice is wrong');
  expect(screen.queryByRole('tab', { name: /My families/ })).toBeNull();
  cleanup();

  get.mockImplementation(async (path: string) =>
    path === '/support/requests'
      ? { requests: [request], counts: { ...counts, families: 1 }, hasFamilies: true }
      : [],
  );
  renderQueue();
  await userEvent.click(await screen.findByRole('tab', { name: /My families 1/ }));
  expect(get).toHaveBeenCalledWith('/support/requests', {
    orgId: 'org',
    view: 'families',
  });
});

it('switches views', async () => {
  renderQueue();
  await screen.findByText('My invoice is wrong');
  await userEvent.click(screen.getByRole('tab', { name: /Mine/ }));
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/support/requests', { orgId: 'org', view: 'mine' }),
  );
});

it('opens a request, takes it and resolves it', async () => {
  patch.mockResolvedValue({ ...detail, assignee: person('me', 'Sam Staff') });
  renderQueue();
  await userEvent.click(await screen.findByText('My invoice is wrong'));
  expect(
    await screen.findByRole('link', { name: /Open the conversation/ }),
  ).toHaveProperty('href', expect.stringContaining('/acme/c/support?thread=t1'));
  await userEvent.click(screen.getByRole('button', { name: 'Take it' }));
  expect(patch).toHaveBeenCalledWith('/support/requests/r1', {
    orgId: 'org',
    assigneeProfileId: 'me',
  });
  await userEvent.click(screen.getByRole('button', { name: 'Resolve' }));
  expect(patch).toHaveBeenLastCalledWith('/support/requests/r1', {
    orgId: 'org',
    status: 'resolved',
  });
});

it('adds an internal note', async () => {
  post.mockResolvedValue({
    ...detail,
    notes: [
      {
        id: 'n1',
        author: person('me', 'Sam Staff'),
        body: 'Called them',
        createdAt: request.createdAt,
      },
    ],
  });
  renderQueue();
  await userEvent.click(await screen.findByText('My invoice is wrong'));
  await userEvent.type(await screen.findByLabelText('Add a note'), 'Called them');
  await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
  expect(post).toHaveBeenCalledWith('/support/requests/r1/notes', {
    orgId: 'org',
    body: 'Called them',
  });
  expect(await screen.findByText('Called them')).toBeTruthy();
});

it('offers only trusted staff for a confidential request', async () => {
  get.mockImplementation(async (path: string) => {
    if (path === '/support/requests') return { requests: [request], counts };
    if (path === '/support/staff') {
      return [
        { ...person('me', 'Sam Staff'), confidential: false },
        { ...person('owner', 'Olive Owner'), confidential: true },
      ];
    }
    return { ...detail, category: 'confidential' };
  });
  renderQueue();
  await userEvent.click(await screen.findByText('My invoice is wrong'));
  const owner = (await screen.findByLabelText('Owner')) as HTMLSelectElement;
  expect([...owner.options].map((option) => option.text)).toEqual([
    'Unassigned',
    'Olive Owner',
  ]);
});
