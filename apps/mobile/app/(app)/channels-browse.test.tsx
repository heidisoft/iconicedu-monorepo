import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ChannelsBrowseScreen from './channels-browse';

const mockPush = jest.fn();
const mockFlag = jest.fn();
const mockFetchDirectory = jest.fn();
const mockLeave = jest.fn();
const mockJoin = jest.fn();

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
jest.mock('@/lib/api/channel/directory', () => ({
  fetchChannelDirectory: (...args: unknown[]) => mockFetchDirectory(...args),
  leaveChannel: (...args: unknown[]) => mockLeave(...args),
}));
jest.mock('@/lib/api/channel/queries', () => ({
  joinConversation: (...args: unknown[]) => mockJoin(...args),
}));

const lounge = {
  channelId: 'c1',
  topic: 'Parents lounge',
  description: null,
  audienceKinds: ['guardian'],
  memberCount: 3,
  isMember: false,
};

let client: QueryClient;

function renderScreen() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <ChannelsBrowseScreen />
    </QueryClientProvider>,
  );
}

afterEach(() => client?.clear());

beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockFetchDirectory.mockResolvedValue([lounge]);
  mockJoin.mockResolvedValue({});
});

it('does not load the directory while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  renderScreen();
  expect(screen.getByText("Browsing channels isn't available yet.")).toBeTruthy();
  expect(mockFetchDirectory).not.toHaveBeenCalled();
});

it('joins a channel and opens it', async () => {
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Join Parents lounge'));
  await waitFor(() => expect(mockJoin).toHaveBeenCalledWith('org-1', 'c1', 'me'));
  expect(mockPush).toHaveBeenCalledWith('/channel/c1');
  expect(mockFetchDirectory).toHaveBeenCalledWith('org-1', 'me');
});

it('leaves a joined channel and reloads the list', async () => {
  mockFetchDirectory
    .mockResolvedValueOnce([{ ...lounge, isMember: true }])
    .mockResolvedValueOnce([lounge]);
  mockLeave.mockResolvedValue({ left: true });
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Leave Parents lounge'));
  await waitFor(() => expect(mockLeave).toHaveBeenCalledWith('org-1', 'c1', 'me'));
  expect(await screen.findByLabelText('Join Parents lounge')).toBeTruthy();
});

it('says when there is nothing to join', async () => {
  mockFetchDirectory.mockResolvedValue([]);
  renderScreen();
  expect(
    await screen.findByText('There are no open channels for you to join yet.'),
  ).toBeTruthy();
});
