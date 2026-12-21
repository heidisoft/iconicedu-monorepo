import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuditEventVM } from '@iconicedu/shared-types';
import ActivityScreen from './activity';

const mockBack = jest.fn();
const mockFlag = jest.fn();
const mockFetch = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { org_id: 'org-1' } }),
}));
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: (key: string) => mockFlag(key),
}));
const mockSignIns = jest.fn();
jest.mock('@/lib/api/audit', () => ({
  fetchMyActivity: (...args: unknown[]) => mockFetch(...args),
  fetchMySignIns: (...args: unknown[]) => mockSignIns(...args),
}));

const event = (
  id: string,
  summary: string,
  extra: Partial<AuditEventVM> = {},
): AuditEventVM => ({
  id,
  action: 'billing.payment_method_removed',
  category: 'billing',
  summary,
  actorKind: 'account',
  actorName: 'Sid Staff',
  targetType: 'billing_record',
  targetId: 'x',
  reason: null,
  changes: [],
  details: {},
  createdAt: '2026-12-12T10:00:00.000Z',
  ...extra,
});

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <ActivityScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockSignIns.mockResolvedValue({ available: true, events: [] });
});

it('lists what was done, with the reason, and loads older events', async () => {
  mockFetch
    .mockResolvedValueOnce({
      events: [event('1', 'Payment method removed', { reason: 'Card expired' })],
      nextCursor: 'c1',
      categories: ['billing'],
    })
    .mockResolvedValueOnce({
      events: [
        event('2', 'Changed a profile', { actorName: 'You', category: 'profile' }),
      ],
      nextCursor: null,
      categories: ['profile'],
    });
  show();

  expect(await screen.findByText('Payment method removed')).toBeTruthy();
  expect(screen.getByText('Reason: Card expired')).toBeTruthy();
  expect(mockFetch).toHaveBeenCalledWith('org-1', null);

  fireEvent.press(screen.getByText('Show older'));
  expect(await screen.findByText('Changed a profile')).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith('org-1', 'c1');
  await waitFor(() => expect(screen.queryByText('Show older')).toBeNull());
});

it('loads nothing while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  show();
  expect(screen.getByText('Your activity isn’t available yet.')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();
});

it('says when there is nothing yet', async () => {
  mockFetch.mockResolvedValue({ events: [], nextCursor: null, categories: [] });
  show();
  expect(await screen.findByText('Nothing yet.')).toBeTruthy();
});

it('lists recent sign-ins after the changes', async () => {
  mockFetch.mockResolvedValue({ events: [], nextCursor: null, categories: [] });
  mockSignIns.mockResolvedValue({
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
  });
  show();
  expect(await screen.findByText('Signed in with email')).toBeTruthy();
  expect(mockSignIns).toHaveBeenCalledWith('org-1');
});

it('leaves sign-ins out where Auth keeps no history', async () => {
  mockFetch.mockResolvedValue({ events: [], nextCursor: null, categories: [] });
  mockSignIns.mockResolvedValue({ available: false, events: [] });
  show();
  expect(await screen.findByText('Nothing yet.')).toBeTruthy();
  expect(screen.queryByText('Sign-ins')).toBeNull();
});
