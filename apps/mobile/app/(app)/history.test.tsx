import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuditEventVM } from '@iconicedu/shared-types';
import RecordHistoryScreen from './history';

const mockFlag = jest.fn();
const mockFetch = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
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
jest.mock('@/lib/api/audit', () => ({
  fetchRecordHistory: (...args: unknown[]) => mockFetch(...args),
}));

const event = (id: string, summary: string): AuditEventVM => ({
  id,
  action: 'staff_assignments.updated',
  category: 'staffing',
  summary,
  actorKind: 'account',
  actorName: 'Ada',
  targetType: 'family',
  targetId: 'f1',
  reason: null,
  changes: [],
  details: {},
  createdAt: '2026-12-12T10:00:00.000Z',
});

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <RecordHistoryScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockParams = { target: 'family', id: 'f1', title: 'Rivera family' };
});

it("shows a family's history, older pages on request", async () => {
  mockFetch
    .mockResolvedValueOnce({
      events: [event('1', 'Changed the dedicated staff of Rivera family')],
      nextCursor: 'c1',
      categories: ['staffing'],
    })
    .mockResolvedValueOnce({
      events: [event('2', 'Added a family link')],
      nextCursor: null,
      categories: ['profile'],
    });
  show();
  expect(screen.getByText('History · Rivera family')).toBeTruthy();
  expect(
    await screen.findByText('Changed the dedicated staff of Rivera family'),
  ).toBeTruthy();
  expect(mockFetch).toHaveBeenCalledWith('org-1', 'family', 'f1', null);
  fireEvent.press(screen.getByText('Show older'));
  expect(await screen.findByText('Added a family link')).toBeTruthy();
  expect(mockFetch).toHaveBeenLastCalledWith('org-1', 'family', 'f1', 'c1');
});

it('refuses a record type with no history', () => {
  mockParams = { target: 'message', id: 'm1' };
  show();
  expect(screen.getByText('History isn’t available here.')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();
});

it('loads nothing while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  show();
  expect(screen.getByText('History isn’t available here.')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();
});
