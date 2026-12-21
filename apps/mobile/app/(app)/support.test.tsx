import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SupportScreen from './support';

const mockPush = jest.fn();
const mockParams = jest.fn((): Record<string, string> => ({}));
const mockFlag = jest.fn();
const mockQueue = jest.fn();
const mockUpdate = jest.fn();
const mockMine = jest.fn();
const mockReopen = jest.fn();
const mockPermissions = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useLocalSearchParams: () => mockParams(),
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
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => mockPermissions(),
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
  mockPermissions.mockReturnValue({ can: () => true, isReady: true });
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
  expect(mockQueue).toHaveBeenCalledWith('org-1', 'unassigned', undefined);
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
  await waitFor(() =>
    expect(mockQueue).toHaveBeenCalledWith('org-1', 'waiting', undefined),
  );
});

it('offers My families only to someone who has some', async () => {
  renderScreen();
  await screen.findByText('Invoice looks wrong');
  expect(screen.queryByLabelText(/My families/)).toBeNull();
  screen.unmount();

  mockQueue.mockResolvedValue({
    requests: [request],
    counts: { ...counts, families: 1 },
    hasFamilies: true,
  });
  renderScreen();
  fireEvent.press(await screen.findByLabelText('My families, 1'));
  await waitFor(() =>
    expect(mockQueue).toHaveBeenCalledWith('org-1', 'families', undefined),
  );
});

it('shows people who don’t answer support their own requests', async () => {
  mockPermissions.mockReturnValue({ can: () => false, isReady: true });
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
  expect(mockQueue).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Still need help'));
  await waitFor(() => expect(mockReopen).toHaveBeenCalledWith('org-1', 'me', 'r2'));
});

it('shows one family’s open requests when opened from My families', async () => {
  mockParams.mockReturnValue({ familyId: 'f1', familyName: 'Rivera family' });
  renderScreen();
  expect(await screen.findByText('Invoice looks wrong')).toBeTruthy();
  expect(screen.getByText('Rivera family')).toBeTruthy();
  expect(mockQueue).toHaveBeenCalledWith('org-1', 'open', 'f1');
  mockParams.mockReturnValue({});
});
