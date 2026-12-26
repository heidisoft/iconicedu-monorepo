import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MySupportRequestVM } from '@iconicedu/shared-types';
import { MyRequests } from './my-requests';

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

const request: MySupportRequestVM = {
  id: 'r1',
  channelId: 'support',
  threadRootMessageId: 'm1',
  threadId: 't1',
  status: 'resolved',
  category: 'billing',
  snippet: 'My invoice is wrong',
  createdAt: '2026-12-10T10:00:00Z',
  resolvedAt: '2026-12-11T10:00:00Z',
  topics: ['general', 'billing', 'scheduling', 'confidential'],
};

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue([request]);
});

function renderList() {
  render(<MyRequests orgId="org" orgSlug="acme" profileId="mum" />);
}

it('shows each request and where it stands, with no internal detail', async () => {
  renderList();
  expect(await screen.findByText('My invoice is wrong')).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/support/my-requests', {
    orgId: 'org',
    profileId: 'mum',
  });
  expect(screen.getByText('Resolved')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open' })).toHaveProperty(
    'href',
    expect.stringContaining('/acme/c/support?thread=t1'),
  );
});

it('asks for more help on a resolved request', async () => {
  post.mockResolvedValue([{ ...request, status: 'open', resolvedAt: null }]);
  renderList();
  await userEvent.click(await screen.findByRole('button', { name: 'Still need help' }));
  expect(post).toHaveBeenCalledWith('/support/my-requests/r1/reopen', {
    orgId: 'org',
    profileId: 'mum',
  });
  expect(await screen.findByText('With support')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Still need help' })).toBeNull();
});

it('lets the requester mark a request confidential', async () => {
  patch.mockResolvedValue([{ ...request, category: 'confidential' }]);
  renderList();
  const topic = (await screen.findByLabelText('Topic')) as HTMLSelectElement;
  expect([...topic.options].map((option) => option.value)).toContain('confidential');
  expect([...topic.options].map((option) => option.value)).not.toContain('class_request');
  await userEvent.selectOptions(topic, 'confidential');
  expect(patch).toHaveBeenCalledWith('/support/my-requests/r1', {
    orgId: 'org',
    profileId: 'mum',
    category: 'confidential',
  });
  expect(await screen.findAllByText(/Confidential/)).toBeTruthy();
});

it('says so when there is nothing yet', async () => {
  get.mockResolvedValue([]);
  renderList();
  expect(await screen.findByText('You haven’t asked support anything yet.')).toBeTruthy();
});

it('offers only the topics the API gives this requester', async () => {
  render(<MyRequests orgId="org" orgSlug="acme" profileId="mum" />);
  const topic = await screen.findByRole('combobox');
  const labels = within(topic)
    .getAllByRole('option')
    .map((option) => option.textContent);
  expect(labels).toEqual([
    'General',
    'Payments and invoices',
    'Scheduling',
    'Confidential',
  ]);
  expect(labels).not.toContain('Tutor pay');
});
