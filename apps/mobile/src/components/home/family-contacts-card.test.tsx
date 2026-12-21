import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FamilyContactsCard } from './family-contacts-card';

const mockPush = jest.fn();
const mockFlag = jest.fn();
const mockContacts = jest.fn();
const mockEnsure = jest.fn();
const mockSupport = jest.fn();

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('@/components/profile/avatar-image', () => ({ AvatarImage: () => null }));
jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: () => mockFlag(),
}));
jest.mock('@/hooks/use-support-channel', () => ({
  useSupportChannel: () => mockSupport(),
}));
jest.mock('@/lib/api/channel/queries', () => ({
  ensureDirectMessageChannelForProfiles: (...args: unknown[]) => mockEnsure(...args),
}));
jest.mock('@/lib/api/staff-assignments', () => ({
  fetchMyContacts: (...args: unknown[]) => mockContacts(...args),
}));

const lee = {
  profileId: 'lee',
  displayName: 'Lee',
  avatarUrl: null,
  forFamily: true,
  classrooms: ['Algebra'],
  messaging: 'support',
  awayUntil: null,
  coverName: null,
};
const toSupport = expect.objectContaining({
  params: expect.objectContaining({ channelId: 'support-1', purpose: 'support' }),
});

let client: QueryClient;
function show() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <FamilyContactsCard orgId="org-1" profileId="mum" />
    </QueryClientProvider>,
  );
}
afterEach(() => client?.clear());
beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockSupport.mockReturnValue({ data: { id: 'support-1' } });
  mockContacts.mockResolvedValue({ contacts: [lee] });
});

it('says who they are, and sends messages through support', async () => {
  show();
  expect(await screen.findByText('Looks after your family, Algebra')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Message support'));
  expect(mockPush).toHaveBeenCalledWith(toSupport);
  expect(mockEnsure).not.toHaveBeenCalled();
});

it('opens a direct message where the academy allows it, or else support', async () => {
  mockContacts.mockResolvedValue({ contacts: [{ ...lee, messaging: 'direct' }] });
  mockEnsure.mockResolvedValueOnce({ channelId: 'dm-1' }).mockResolvedValueOnce(null);
  show();
  fireEvent.press(await screen.findByLabelText('Message Lee'));
  await waitFor(() =>
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ channelId: 'dm-1' }) }),
    ),
  );
  expect(mockEnsure).toHaveBeenCalledWith('org-1', 'mum', 'lee');
  fireEvent.press(await screen.findByLabelText('Message Lee'));
  await waitFor(() => expect(mockPush).toHaveBeenLastCalledWith(toSupport));
});

it('says when they are away and who covers', async () => {
  mockContacts.mockResolvedValue({
    contacts: [{ ...lee, awayUntil: '2027-01-02', coverName: 'Sam' }],
  });
  show();
  expect(
    await screen.findByText('Away until Jan 2, 2027. Sam is covering.'),
  ).toBeTruthy();
});

it('shows nothing, and asks for nothing, while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  show();
  expect(screen.queryByText('Your contact')).toBeNull();
  expect(mockContacts).not.toHaveBeenCalled();
});
