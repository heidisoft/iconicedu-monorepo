import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ChannelsBrowseScreen from './channels-browse';

// ADR-040 §8: the organization has every add-on on, unless a test says otherwise.
let mockCommunityOn = true;
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({
    can: () => false,
    canSomewhere: () => false,
    hasAddOn: () => mockCommunityOn,
    isReady: true,
  }),
}));

jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: (props: { visible: boolean; children: React.ReactNode }) =>
    props.visible ? props.children : null,
}));

const mockPush = jest.fn();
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
  mockCommunityOn = true;
  mockFetchDirectory.mockResolvedValue([lounge]);
  mockJoin.mockResolvedValue({});
});

it('joins a channel and opens it', async () => {
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Join Parents lounge'));
  await waitFor(() =>
    expect(mockJoin).toHaveBeenCalledWith('org-1', 'c1', 'me', undefined),
  );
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

it('shows a community’s rules when joining asks for them, then joins', async () => {
  const { ApiError } = jest.requireActual('@/lib/api/http-client');
  mockJoin.mockRejectedValueOnce(
    new ApiError('Agree to the community rules.', 403, { reason: 'agree_first' }),
  );
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Join Parents lounge'));
  fireEvent.press(await screen.findByLabelText('I agree'));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/channel/c1'));
  expect(mockJoin).toHaveBeenLastCalledWith('org-1', 'c1', 'me', true);
});

it('says in the API’s words why someone can’t join', async () => {
  const { ApiError } = jest.requireActual('@/lib/api/http-client');
  mockJoin.mockRejectedValue(
    new ApiError('Confirm your email first.', 403, { reason: 'verify_first' }),
  );
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Join Parents lounge'));
  expect(await screen.findByText('Confirm your email first.')).toBeTruthy();
  expect(mockPush).not.toHaveBeenCalled();
});

it('leads to their own community page', async () => {
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Your community'));
  expect(mockPush).toHaveBeenCalledWith('/community');
});

it('offers nothing while Community channels is off (ADR-042 §8)', () => {
  mockCommunityOn = false;
  renderScreen();
  expect(screen.getByText('Your academy doesn’t have channels to browse.')).toBeTruthy();
  expect(mockFetchDirectory).not.toHaveBeenCalled();
});
