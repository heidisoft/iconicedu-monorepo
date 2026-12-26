import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuditEventVM } from '@iconicedu/shared-types';
import { OrgAuditLog } from './org-audit-log';

const { get, getText } = vi.hoisted(() => ({ get: vi.fn(), getText: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, getText }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const event = (
  id: string,
  summary: string,
  extra: Partial<AuditEventVM> = {},
): AuditEventVM => ({
  id,
  action: 'role.assigned',
  category: 'access',
  summary,
  actorKind: 'account',
  actorName: 'Ada Admin',
  targetType: 'account',
  targetId: 'acct',
  reason: null,
  changes: [],
  details: {},
  createdAt: '2026-12-12T10:00:00.000Z',
  ...extra,
});

const page = (events: AuditEventVM[], nextCursor: string | null = null) => ({
  events,
  nextCursor,
  categories: ['access', 'billing', 'safeguarding'],
});

beforeEach(() => {
  vi.clearAllMocks();
});

it('lists events newest first and appends older pages', async () => {
  const user = userEvent.setup();
  get
    .mockResolvedValueOnce(page([event('1', 'Made Tom Staff')], 'c1'))
    .mockResolvedValueOnce(page([event('2', 'Created the custom role Leads')]));
  render(<OrgAuditLog orgId="org-1" />);

  expect(await screen.findByText('Made Tom Staff')).toBeInTheDocument();
  expect(screen.getByText('Ada Admin')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(
    '/audit/org-1',
    { before: null, category: null },
    { cache: 'no-store' },
  );

  await user.click(screen.getByRole('button', { name: 'Show older' }));
  expect(await screen.findByText('Created the custom role Leads')).toBeInTheDocument();
  expect(screen.getByText('Made Tom Staff')).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith(
    '/audit/org-1',
    { before: 'c1', category: null },
    { cache: 'no-store' },
  );
  expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
});

it('shows the reason and what changed, and filters by category', async () => {
  const user = userEvent.setup();
  get.mockResolvedValue(
    page([
      event('1', 'Payment method removed', {
        category: 'billing',
        reason: 'Card expired',
        changes: [{ field: 'brand', before: 'visa', after: null }],
        actorKind: 'provider',
        actorName: null,
      }),
    ]),
  );
  render(<OrgAuditLog orgId="org-1" />);

  expect(await screen.findByText('Reason: Card expired')).toBeInTheDocument();
  expect(screen.getByText('Payment provider')).toBeInTheDocument();
  expect(screen.getByText('visa → —')).toBeInTheDocument();

  await user.selectOptions(screen.getByLabelText('Show'), 'billing');
  expect(get).toHaveBeenLastCalledWith(
    '/audit/org-1',
    { before: null, category: 'billing' },
    { cache: 'no-store' },
  );
});

it('downloads the log as CSV', async () => {
  const user = userEvent.setup();
  get.mockResolvedValue(page([event('1', 'Made Tom Staff')]));
  getText.mockResolvedValue('"When"\r\n');
  const createObjectURL = vi.fn(() => 'blob:x');
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  render(<OrgAuditLog orgId="org-1" />);

  await user.click(await screen.findByRole('button', { name: 'Download CSV' }));
  expect(getText).toHaveBeenCalledWith(
    '/audit/org-1/export',
    { category: null },
    { cache: 'no-store' },
  );
  expect(createObjectURL).toHaveBeenCalled();
  expect(click).toHaveBeenCalled();
  click.mockRestore();
});

it('says when nothing has been recorded or the log cannot load', async () => {
  get.mockResolvedValueOnce(page([]));
  const { unmount } = render(<OrgAuditLog orgId="org-1" />);
  expect(await screen.findByText('Nothing recorded yet')).toBeInTheDocument();
  unmount();

  get.mockRejectedValueOnce(new Error('nope'));
  render(<OrgAuditLog orgId="org-1" />);
  expect(await screen.findByText('Could not load the history.')).toBeInTheDocument();
});
