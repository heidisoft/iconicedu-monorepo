import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MessageReportDetailVM, MessageReportVM } from '@iconicedu/shared-types';
import { ModerationQueue } from './moderation-queue';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const report: MessageReportVM = {
  id: 'r1',
  reason: 'bullying',
  isConfidential: false,
  status: 'open',
  outcome: null,
  conversation: { kind: 'dm', label: 'Direct message' },
  subject: { profileId: 'tam', displayName: 'Tam Tutor', kind: 'educator' },
  reporter: { profileId: 'pat', displayName: 'Pat Parent', kind: 'guardian' },
  snippet: 'Something unkind',
  createdAt: '2026-12-20T10:00:00Z',
  closedAt: null,
  otherReports: 1,
};
const detail: MessageReportDetailVM = {
  ...report,
  note: 'My child was upset',
  messages: [
    {
      id: 'm0',
      isReported: false,
      senderName: 'Kit',
      createdAt: '2026-12-20T09:58:00Z',
      text: 'Hello',
      attachments: [],
    },
    {
      id: 'm1',
      isReported: true,
      senderName: 'Tam Tutor',
      createdAt: '2026-12-20T09:59:00Z',
      text: 'Something unkind, in full',
      attachments: [{ name: 'photo.png', url: null }],
    },
  ],
  isErased: false,
  isMessageDeleted: false,
  events: [
    {
      id: 'e1',
      kind: 'reported',
      actorName: 'Pat Parent',
      details: {},
      createdAt: '2026-12-20T10:00:00Z',
    },
  ],
  canPause: true,
  canSuspend: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  get.mockImplementation(async (path: string) => {
    if (path === '/message-reports') return { reports: [report], openCount: 1 };
    if (path === '/message-reports/restrictions') {
      return [
        {
          accountId: 'a1',
          displayName: 'Tam Tutor',
          kind: 'pause',
          endsAt: '2026-12-22T10:00:00Z',
          canLift: true,
        },
      ];
    }
    return detail;
  });
  post.mockResolvedValue(detail);
});

it('shows a report with the conversation around it', async () => {
  const user = userEvent.setup();
  render(<ModerationQueue orgId="org" />);
  await user.click(await screen.findByText('Something unkind'));
  expect(get).toHaveBeenCalledWith('/message-reports/r1', { orgId: 'org' });
  expect(await screen.findByText('My child was upset')).toBeTruthy();
  expect(screen.getByText('Something unkind, in full')).toBeTruthy();
  expect(screen.getByText(/photo.png \(no longer available\)/)).toBeTruthy();
  // The API said they may not suspend, so it isn't offered.
  expect(screen.queryByRole('button', { name: /Suspend/ })).toBeNull();
});

it('opens the report a notification links to', async () => {
  render(<ModerationQueue orgId="org" initialReportId="r1" />);
  expect(await screen.findByText('My child was upset')).toBeTruthy();
});

it('asks before removing the message, and pauses for the chosen time', async () => {
  const user = userEvent.setup();
  render(<ModerationQueue orgId="org" initialReportId="r1" />);
  await user.click(await screen.findByRole('button', { name: 'Remove message' }));
  expect(post).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/message-reports/r1/actions', {
      orgId: 'org',
      action: 'remove',
    }),
  );
  await user.selectOptions(screen.getByLabelText(/posting for/), '168');
  await user.click(screen.getByRole('button', { name: 'Pause posting' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/message-reports/r1/actions', {
      orgId: 'org',
      action: 'pause',
      hours: 168,
    }),
  );
});

it('says why an action was refused', async () => {
  const user = userEvent.setup();
  post.mockRejectedValue(new Error('This report is already closed'));
  render(<ModerationQueue orgId="org" initialReportId="r1" />);
  await user.click(await screen.findByRole('button', { name: 'Close without action' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This report is already closed',
  );
});

it('lists who is paused and lets them post again', async () => {
  const user = userEvent.setup();
  post.mockResolvedValue([]);
  render(<ModerationQueue orgId="org" />);
  await user.click(screen.getByRole('tab', { name: 'Paused and suspended' }));
  await user.click(await screen.findByRole('button', { name: /Let Tam Tutor post/ }));
  expect(post).toHaveBeenCalledWith('/message-reports/restrictions/a1/lift', {
    orgId: 'org',
    kind: 'pause',
  });
  expect(await screen.findByText('Nobody is paused or suspended')).toBeTruthy();
});
