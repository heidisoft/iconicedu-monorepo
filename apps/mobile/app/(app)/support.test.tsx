import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SupportScreen from './support';

const mockPush = jest.fn();
const mockFlag = jest.fn();
const mockQueue = jest.fn();
const mockUpdate = jest.fn();
const mockMine = jest.fn();
const mockReopen = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { org_id: 'org-1' } }),
}));
jest.mock('@/hooks/use-profile', () => ({ useProfile: () => ({ data: { id: 'me' } }) }));
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: () => mockFlag(),
}));
jest.mock('@/lib/api/http-client', () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(message: string, code: number) {
      super(message);
      this.status = code;
    }
  },
}));
jest.mock('@/lib/api/support/requests', () => ({
  fetchSupportQueue: (...args: unknown[]) => mockQueue(...args),
  updateSupportRequest: (...args: unknown[]) => mockUpdate(...args),
  fetchMySupportRequests: (...args: unknown[]) => mockMine(...args),
  reopenMySupportRequest: (...args: unknown[]) => mockReopen(...args),
}));

const person = (profileId: string, displayName: string) => ({
  profileId,
  displayName,
  avatarUrl: null,
});

const request = {
  id: 'r1',
  channelId: 'support-1',
  threadRootMessageId: 'm1',
  threadId: null,
  status: 'new',
  category: 'billing',
  priority: 'normal',
  requester: person('parent-1', 'Pat Parent'),
  assignee: null,
  snippet: 'Invoice looks wrong',
  createdAt: new Date().toISOString(),
  firstResponseAt: null,
  lastRequesterMessageAt: new Date().toISOString(),
  lastStaffMessageAt: null,
  resolvedAt: null,
  continuedFromRequestId: null,
  following: false,
};

const counts = { unassigned: 1, mine: 0, open: 1, waiting: 0, resolved: 0 };

let client: QueryClient;

function renderScreen() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <SupportScreen />
    </QueryClientProvider>,
  );
}

afterEach(() => client?.clear());

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockQueue.mockResolvedValue({ requests: [request], counts });
  mockUpdate.mockResolvedValue({});
  mockReopen.mockResolvedValue([]);
});

it('loads nothing while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  renderScreen();
  expect(screen.getByText("Support isn't available yet.")).toBeTruthy();
  expect(mockQueue).not.toHaveBeenCalled();
});

it('shows staff the queue and lets them take a request', async () => {
  renderScreen();
  expect(await screen.findByText('Invoice looks wrong')).toBeTruthy();
  expect(mockQueue).toHaveBeenCalledWith('org-1', 'unassigned');
  fireEvent.press(screen.getByText('Take it'));
  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith('r1', {
      orgId: 'org-1',
      assigneeProfileId: 'me',
    }),
  );
  expect(mockQueue).toHaveBeenCalledTimes(2);
});

it('resolves a request, switches views and opens the conversation', async () => {
  renderScreen();
  fireEvent.press(await screen.findByText('Resolve'));
  await waitFor(() =>
    expect(mockUpdate).toHaveBeenCalledWith('r1', { orgId: 'org-1', status: 'resolved' }),
  );
  fireEvent.press(screen.getByLabelText('Open Invoice looks wrong'));
  expect(mockPush).toHaveBeenCalledWith('/channel/support-1');
  fireEvent.press(screen.getByLabelText('Waiting, 0'));
  await waitFor(() => expect(mockQueue).toHaveBeenCalledWith('org-1', 'waiting'));
});

it('falls back to the person’s own requests when the queue is refused', async () => {
  const { ApiError } = jest.requireMock('@/lib/api/http-client');
  mockQueue.mockRejectedValue(new ApiError('Forbidden', 403));
  mockMine.mockResolvedValue([
    {
      id: 'r2',
      channelId: 'support-1',
      threadRootMessageId: 'm2',
      threadId: null,
      status: 'resolved',
      category: 'general',
      snippet: 'Where is the timetable?',
      createdAt: new Date().toISOString(),
      resolvedAt: new Date().toISOString(),
    },
  ]);
  renderScreen();
  expect(await screen.findByText('Where is the timetable?')).toBeTruthy();
  expect(screen.getByText('My requests')).toBeTruthy();
  expect(mockMine).toHaveBeenCalledWith('org-1', 'me');
  fireEvent.press(screen.getByText('Still need help'));
  await waitFor(() => expect(mockReopen).toHaveBeenCalledWith('org-1', 'me', 'r2'));
});
