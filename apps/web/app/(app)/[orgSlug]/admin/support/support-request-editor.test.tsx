import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SupportRequestDetailVM, SupportRequestVM } from '@iconicedu/shared-types';
import { SupportRequestEditor } from './support-request-editor';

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
  openToYou: true,
};
const counts = { unassigned: 1, mine: 0, open: 1, waiting: 0, resolved: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  // The open tab is kept in `?tab=`; start each test on the first one.
  window.history.replaceState(null, '', '/');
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

function renderEditor() {
  render(
    <SupportRequestEditor
      orgId="org"
      orgSlug="acme"
      requestId="r1"
      meProfileId="me"
      back={{ href: '/acme/admin/support', label: 'Unassigned' }}
    />,
  );
}

it('shows the request with a way back to its view', async () => {
  renderEditor();
  expect(
    await screen.findByRole('heading', { name: 'My invoice is wrong' }),
  ).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/support/requests/r1', { orgId: 'org' });
  // The picker asks for those who may answer this request.
  expect(get).toHaveBeenCalledWith('/support/staff', { orgId: 'org', requestId: 'r1' });
  expect(screen.getByRole('link', { name: /Unassigned/ }).getAttribute('href')).toBe(
    '/acme/admin/support',
  );
});

it('takes it and resolves it', async () => {
  patch.mockResolvedValue({ ...detail, assignee: person('me', 'Sam Staff') });
  renderEditor();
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
  renderEditor();
  await userEvent.click(await screen.findByRole('tab', { name: /Notes/ }));
  await userEvent.type(await screen.findByLabelText('Add a note'), 'Called them');
  await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
  expect(post).toHaveBeenCalledWith('/support/requests/r1/notes', {
    orgId: 'org',
    body: 'Called them',
  });
  expect(await screen.findByText('Called them')).toBeTruthy();
});

it('asks again who may answer when the topic changes', async () => {
  patch.mockResolvedValue({ ...detail, category: 'technical' });
  renderEditor();
  const topic = (await screen.findByLabelText('Topic')) as HTMLSelectElement;
  await userEvent.selectOptions(topic, 'technical');
  expect(patch).toHaveBeenCalledWith('/support/requests/r1', {
    orgId: 'org',
    category: 'technical',
  });
  await vi.waitFor(() =>
    expect(get.mock.calls.filter(([path]) => path === '/support/staff')).toHaveLength(2),
  );
});

it('says so and changes nothing more once a move hands it to a team the reader is not on', async () => {
  patch.mockResolvedValue({ ...detail, category: 'billing', openToYou: false });
  get.mockImplementation(async (path: string) => {
    if (path === '/support/staff')
      return [{ ...person('me', 'Sam Staff'), confidential: false }];
    return { ...detail, category: 'general' };
  });
  renderEditor();
  await userEvent.selectOptions(await screen.findByLabelText('Topic'), 'billing');
  expect(
    await screen.findByText(/kept to their team, and you are not on it/),
  ).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'Back to the queue' }).getAttribute('href'),
  ).toBe('/acme/admin/support');
  expect((screen.getByLabelText('Topic') as HTMLSelectElement).disabled).toBe(true);
  expect(
    (screen.getByRole('button', { name: 'Resolve' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  // Nobody to pick from for a request that is no longer theirs.
  expect(get.mock.calls.filter(([path]) => path === '/support/staff')).toHaveLength(1);
});

it('offers only trusted staff for a confidential request', async () => {
  get.mockImplementation(async (path: string) => {
    if (path === '/support/staff') {
      return [
        { ...person('me', 'Sam Staff'), confidential: false },
        { ...person('owner', 'Olive Owner'), confidential: true },
      ];
    }
    return { ...detail, category: 'confidential' };
  });
  renderEditor();
  const owner = (await screen.findByLabelText('Owner')) as HTMLSelectElement;
  await screen.findByRole('option', { name: 'Olive Owner' });
  expect([...owner.options].map((option) => option.text)).toEqual([
    'Unassigned',
    'Olive Owner',
  ]);
});
