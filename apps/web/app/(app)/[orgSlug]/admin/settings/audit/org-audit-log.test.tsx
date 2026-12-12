import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OrgAuditEventVM } from '@iconicedu/shared-types';
import { OrgAuditLog } from './org-audit-log';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const event = (id: string, summary: string): OrgAuditEventVM => ({
  id,
  action: 'role.assigned',
  summary,
  actorName: 'Ada Admin',
  targetType: 'account',
  targetId: 'acct',
  details: {},
  createdAt: '2026-12-12T10:00:00.000Z',
});

beforeEach(() => {
  vi.clearAllMocks();
});

it('lists events newest first and appends older pages', async () => {
  const user = userEvent.setup();
  get
    .mockResolvedValueOnce({ events: [event('1', 'Made Tom Staff')], nextCursor: 'c1' })
    .mockResolvedValueOnce({
      events: [event('2', 'Created the custom role Leads')],
      nextCursor: null,
    });
  render(<OrgAuditLog orgId="org-1" />);

  expect(await screen.findByText('Made Tom Staff')).toBeInTheDocument();
  expect(screen.getByText('Ada Admin')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(
    '/org-audit/org-1',
    { before: null },
    { cache: 'no-store' },
  );

  await user.click(screen.getByRole('button', { name: 'Show older' }));
  expect(await screen.findByText('Created the custom role Leads')).toBeInTheDocument();
  expect(screen.getByText('Made Tom Staff')).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith(
    '/org-audit/org-1',
    { before: 'c1' },
    { cache: 'no-store' },
  );
  expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
});

it('says when nothing has been recorded or the log cannot load', async () => {
  get.mockResolvedValueOnce({ events: [], nextCursor: null });
  const { unmount } = render(<OrgAuditLog orgId="org-1" />);
  expect(await screen.findByText('Nothing recorded yet')).toBeInTheDocument();
  unmount();

  get.mockRejectedValueOnce(new Error('nope'));
  render(<OrgAuditLog orgId="org-1" />);
  expect(await screen.findByText('Could not load the audit log.')).toBeInTheDocument();
});
