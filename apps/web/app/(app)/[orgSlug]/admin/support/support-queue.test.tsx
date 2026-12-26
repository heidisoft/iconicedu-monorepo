import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SupportRequestDetailVM, SupportRequestVM } from '@iconicedu/shared-types';
import { SupportQueue } from './support-queue';
import { filterSupportRequests } from './support-queue-format';

const { get, post, patch } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post, patch }),
}));
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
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
  openToYou: true,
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

it('opens a request on its own page, remembering the view', async () => {
  renderQueue();
  const link = await screen.findByRole('link', { name: 'My invoice is wrong' });
  expect(link.getAttribute('href')).toBe('/acme/admin/support/r1?from=unassigned');
  await userEvent.click(screen.getByText('Mia Mum'));
  expect(push).toHaveBeenCalledWith('/acme/admin/support/r1?from=unassigned');
});

it('searches and filters what the view returned', async () => {
  const other: SupportRequestVM = {
    ...request,
    id: 'r2',
    snippet: 'When is the next lesson?',
    category: 'scheduling',
    priority: 'urgent',
    assignee: person('me', 'Sam Staff'),
  };
  get.mockImplementation(async () => ({ requests: [request, other], counts }));
  renderQueue();
  await screen.findByText('My invoice is wrong');
  await userEvent.type(
    screen.getByPlaceholderText('Search questions and people'),
    'lesson',
  );
  expect(screen.queryByText('My invoice is wrong')).toBeNull();
  expect(screen.getByText('When is the next lesson?')).toBeTruthy();
  await userEvent.clear(screen.getByPlaceholderText('Search questions and people'));
  await userEvent.type(
    screen.getByPlaceholderText('Search questions and people'),
    'nothing',
  );
  expect(screen.getByText('No requests match these filters.')).toBeTruthy();
});

it('filters by topic, priority and owner', () => {
  const mine = { ...request, id: 'r2', assignee: person('me', 'Sam Staff') };
  const urgent = { ...request, id: 'r3', priority: 'urgent' as const };
  const all = { search: '', category: 'all', priority: 'all', owner: 'all' };
  const ids = (filters: typeof all) =>
    filterSupportRequests([request, mine, urgent], filters, 'me').map(({ id }) => id);
  expect(ids({ ...all, owner: 'me' })).toEqual(['r2']);
  expect(ids({ ...all, owner: 'none' })).toEqual(['r1', 'r3']);
  expect(ids({ ...all, priority: 'urgent' })).toEqual(['r3']);
  expect(ids({ ...all, category: 'scheduling' })).toEqual([]);
  expect(ids({ ...all, search: 'sam' })).toEqual(['r2']);
});
