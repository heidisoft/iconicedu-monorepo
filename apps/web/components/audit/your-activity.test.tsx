import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AuditEventVM } from '@iconicedu/shared-types';
import { YourActivity } from './your-activity';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const event = (summary: string, actorName: string | null): AuditEventVM => ({
  id: summary,
  action: 'billing.payment_method_removed',
  category: 'billing',
  summary,
  actorKind: 'account',
  actorName,
  targetType: 'billing_record',
  targetId: 'x',
  reason: null,
  changes: [],
  details: {},
  createdAt: '2026-12-12T10:00:00.000Z',
});

const noSignIns = { events: [], available: true };

beforeEach(() => vi.clearAllMocks());

function respond(page: unknown, signIns: unknown = noSignIns) {
  get.mockImplementation(async (path: string) =>
    path.endsWith('/sign-ins') ? signIns : page,
  );
}

it('lists what the person did and what was done to them', async () => {
  respond({
    events: [
      event('Payment method removed', 'Sid Staff'),
      event('Changed a profile', 'You'),
    ],
    nextCursor: null,
    categories: ['billing', 'profile'],
  });
  render(<YourActivity orgId="org-1" />);

  expect(await screen.findByText('Payment method removed')).toBeInTheDocument();
  expect(screen.getByText('You')).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(
    '/audit/org-1/me',
    { before: null, category: null },
    { cache: 'no-store' },
  );
  expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
});

it('says when there is nothing yet', async () => {
  respond({ events: [], nextCursor: null, categories: [] });
  render(<YourActivity orgId="org-1" />);
  expect(await screen.findByText('Nothing yet')).toBeInTheDocument();
  expect(screen.queryByLabelText('Show')).not.toBeInTheDocument();
});

it('lists recent sign-ins from the API', async () => {
  respond(
    { events: [], nextCursor: null, categories: [] },
    {
      available: true,
      events: [
        {
          id: 's1',
          kind: 'signed_in',
          summary: 'Signed in with email',
          method: 'email',
          ipAddress: '203.0.113.7',
          occurredAt: '2026-12-20T09:00:00.000Z',
        },
      ],
    },
  );
  render(<YourActivity orgId="org-1" />);
  expect(await screen.findByText('Signed in with email')).toBeInTheDocument();
  expect(screen.getByText(/203\.0\.113\.7/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/audit/org-1/me/sign-ins', undefined, {
    cache: 'no-store',
  });
});

it('leaves sign-ins out where Auth keeps no history', async () => {
  respond(
    { events: [], nextCursor: null, categories: [] },
    { available: false, events: [] },
  );
  render(<YourActivity orgId="org-1" />);
  expect(await screen.findByText('Nothing yet')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Sign-ins' })).not.toBeInTheDocument();
});
