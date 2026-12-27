import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CommunityScreen from './community';

const mockGet = jest.fn();
const mockPost = jest.fn();
let mockKind = 'guardian';
let mockCommunityOn = true;
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({
    can: () => false,
    canSomewhere: () => false,
    hasAddOn: () => mockCommunityOn,
    isReady: true,
  }),
}));

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({ data: { org_id: 'org-1' } }),
}));
jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({ data: { id: 'me', kind: mockKind } }),
}));
jest.mock('@/lib/api/http-client', () => ({
  apiGet: (...args: unknown[]) => mockGet(...args),
  apiPost: (...args: unknown[]) => mockPost(...args),
}));

const me = { orgId: 'org-1', profileId: 'me' };
const mine = {
  hasAgreed: true,
  heldPosts: [
    {
      id: 'h1',
      channelId: 'c1',
      channelTopic: 'Grade 6 maths',
      content: 'My first question',
      createdAt: '2026-12-20T10:00:00Z',
    },
  ],
  publicationRequests: [
    {
      publicationId: 'p1',
      title: 'How much practice?',
      slug: 'how-much',
      isLive: false,
      consent: 'pending',
      bodies: ['Twenty minutes a day'],
      authorName: 'Pat',
    },
  ],
  blocked: [{ profileId: 'x', displayName: 'Rude Person', blockedAt: '2026-12-20' }],
};
let client: QueryClient;

function renderScreen() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <CommunityScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mockKind = 'guardian';
  mockCommunityOn = true;
  mockGet.mockReset().mockResolvedValue(mine);
  mockPost.mockReset().mockResolvedValue({});
});
afterEach(() => client?.clear());

it('lets people take things back, but not say yes, while the community is off (ADR-040 §8)', async () => {
  mockCommunityOn = false;
  renderScreen();
  expect(await screen.findByText('Twenty minutes a day')).toBeTruthy();
  expect(screen.getByText(/switched the community off/)).toBeTruthy();
  expect(screen.queryByLabelText('Yes, publish it')).toBeNull();
  fireEvent.press(screen.getByLabelText('No'));
  await waitFor(() =>
    expect(mockPost).toHaveBeenCalledWith('/community/publications/p1/answer', {
      ...me,
      agree: false,
    }),
  );
  expect(screen.getByLabelText('Take back')).toBeTruthy();
  expect(screen.getByLabelText('Unblock Rude Person')).toBeTruthy();
});

it('shows exactly what would be public, and sends the answer', async () => {
  renderScreen();
  expect(await screen.findByText('Twenty minutes a day')).toBeTruthy();
  expect(mockGet).toHaveBeenCalledWith('/community/me', me);
  fireEvent.press(screen.getByLabelText('Yes, publish it'));
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  expect(mockPost).toHaveBeenCalledWith('/community/publications/p1/answer', {
    ...me,
    agree: true,
  });
});

it('unblocks someone, and says when a post was already decided', async () => {
  renderScreen();
  fireEvent.press(await screen.findByLabelText('Unblock Rude Person'));
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  expect(mockPost).toHaveBeenCalledWith('/community/blocks/remove', {
    ...me,
    blockedProfileId: 'x',
  });
  mockPost.mockRejectedValue(new Error('A moderator has already decided this post.'));
  await waitFor(() =>
    expect(screen.getByLabelText('Take back').props.accessibilityState.disabled).toBe(
      false,
    ),
  );
  fireEvent.press(screen.getByLabelText('Take back'));
  expect(await screen.findByText(/already decided/)).toBeTruthy();
});

it('is not for students', () => {
  mockKind = 'child';
  renderScreen();
  expect(screen.getByText('The community is for adults.')).toBeTruthy();
  expect(mockGet).not.toHaveBeenCalled();
});
