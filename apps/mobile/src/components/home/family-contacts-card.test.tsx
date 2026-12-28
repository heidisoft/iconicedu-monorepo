import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Text } from 'react-native';
import {
  FamilyContactButton,
  FamilyContactRows,
  FamilyContactsCard,
} from './family-contacts-card';

const mockPush = jest.fn();
const mockContacts = jest.fn();
const mockEnsure = jest.fn();
const mockSupport = jest.fn();
const mockAsk = jest.fn();

// ADR-040 §8: the organization has every add-on on, unless a test says otherwise.
let mockDedicatedStaff = true;
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({
    can: () => false,
    canSomewhere: () => false,
    hasAddOn: () => mockDedicatedStaff,
    isReady: true,
  }),
}));

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));
jest.mock('@/components/profile/avatar-image', () => ({ AvatarImage: () => null }));
jest.mock('@/hooks/use-support-channel', () => ({
  useSupportChannel: () => mockSupport(),
}));
jest.mock('@/lib/api/channel/queries', () => ({
  ensureDirectMessageChannelForProfiles: (...args: unknown[]) => mockEnsure(...args),
}));
jest.mock('@/lib/api/staff-assignments', () => ({
  fetchMyContacts: (...args: unknown[]) => mockContacts(...args),
  askFamilyQuestion: (...args: unknown[]) => mockAsk(...args),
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
function show(Contacts = FamilyContactsCard) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <Contacts orgId="org-1" profileId="mum" />
    </QueryClientProvider>,
  );
}
afterEach(() => client?.clear());
beforeEach(() => {
  jest.clearAllMocks();
  mockDedicatedStaff = true;
  mockSupport.mockReturnValue({ data: { id: 'support-1' } });
  mockContacts.mockResolvedValue({ contacts: [lee] });
});

it('shows nothing, and asks for nothing, while Dedicated staff & teams is off', () => {
  mockDedicatedStaff = false;
  show();
  expect(screen.queryByText('Looks after your family, Algebra')).toBeNull();
  expect(mockContacts).not.toHaveBeenCalled();
});

it('says who they are, and asks them a question right there', async () => {
  mockAsk.mockResolvedValue({ channelId: 'support-1', messageId: 'm-1' });
  show();
  expect(await screen.findByText('Looks after your family, Algebra')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Ask Lee a question'));
  expect(screen.getByText('Goes to Lee, who looks after your family.')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Your question'), '  When is pickup?  ');
  fireEvent.press(screen.getByLabelText('Send'));
  await waitFor(() =>
    expect(mockAsk).toHaveBeenCalledWith({
      orgId: 'org-1',
      content: 'When is pickup?',
      clientMessageId: expect.any(String),
    }),
  );
  expect(await screen.findByText('Question sent')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Open the conversation'));
  expect(mockPush).toHaveBeenCalledWith(toSupport);
  expect(mockEnsure).not.toHaveBeenCalled();
});

it('keeps the question and says why when it isn’t sent', async () => {
  mockAsk.mockRejectedValue(new Error('Your academy hasn’t set up support yet.'));
  show();
  fireEvent.press(await screen.findByLabelText('Ask Lee a question'));
  fireEvent.changeText(screen.getByLabelText('Your question'), 'Hello');
  fireEvent.press(screen.getByLabelText('Send'));
  expect(await screen.findByText('Your academy hasn’t set up support yet.')).toBeTruthy();
  expect(screen.getByLabelText('Your question').props.value).toBe('Hello');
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

describe('FamilyContactRows, in Messages (ADR-042 §8)', () => {
  it('is one row that messages the contact', async () => {
    mockContacts.mockResolvedValue({ contacts: [{ ...lee, messaging: 'direct' }] });
    mockEnsure.mockResolvedValue({ channelId: 'dm-1' });
    show(FamilyContactRows);
    expect(await screen.findByText('Looks after your family, Algebra')).toBeTruthy();
    expect(screen.queryByText('Your contact')).toBeNull();
    fireEvent.press(screen.getByLabelText('Message Lee, your contact'));
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ channelId: 'dm-1' }),
        }),
      ),
    );
  });

  it('asks a question where direct messages aren’t allowed, and says who is away', async () => {
    mockContacts.mockResolvedValue({
      contacts: [{ ...lee, awayUntil: '2027-01-02', coverName: 'Sam' }],
    });
    show(FamilyContactRows);
    expect(
      await screen.findByText('Away until Jan 2, 2027. Sam is covering.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Ask Lee, your contact'));
    expect(screen.getByLabelText('Your question')).toBeTruthy();
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('shows nothing when there is nobody', async () => {
    mockContacts.mockResolvedValue({ contacts: [] });
    show(FamilyContactRows);
    await waitFor(() => expect(mockContacts).toHaveBeenCalled());
    expect(screen.toJSON()).toBeNull();
  });
});

describe('FamilyContactButton (ADR-040 §9)', () => {
  function showButton() {
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    render(
      <QueryClientProvider client={client}>
        <FamilyContactButton
          orgId="org-1"
          profileId="mum"
          fallback={<Text>Support</Text>}
        />
      </QueryClientProvider>,
    );
  }

  it('asks the contact by first name, in the same sheet', async () => {
    mockContacts.mockResolvedValue({ contacts: [{ ...lee, displayName: 'Marc Diaz' }] });
    mockAsk.mockResolvedValue({ channelId: 'support-1', messageId: 'm-1' });
    showButton();
    expect(await screen.findByText('Ask Marc')).toBeTruthy();
    expect(screen.queryByText('Support')).toBeNull();
    fireEvent.press(screen.getByLabelText('Ask Marc Diaz a question'));
    fireEvent.changeText(screen.getByLabelText('Your question'), 'When is pickup?');
    fireEvent.press(screen.getByLabelText('Send'));
    await waitFor(() => expect(mockAsk).toHaveBeenCalled());
  });

  it('keeps the Support button for families without a contact', async () => {
    mockContacts.mockResolvedValue({ contacts: [] });
    showButton();
    await waitFor(() => expect(mockContacts).toHaveBeenCalled());
    expect(screen.getByText('Support')).toBeTruthy();
    expect(screen.queryByText(/^Ask /)).toBeNull();
  });

  it('keeps the Support button while Dedicated staff & teams is off', () => {
    mockDedicatedStaff = false;
    showButton();
    expect(screen.getByText('Support')).toBeTruthy();
    expect(mockContacts).not.toHaveBeenCalled();
  });
});
