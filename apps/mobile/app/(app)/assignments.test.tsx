import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssignedWorkRow } from '@/components/home/assigned-work-row';
import AssignmentsScreen from './assignments';

const mockPush = jest.fn();
const mockFlag = jest.fn();
const mockWork = jest.fn();
const mockCan = jest.fn();
const mockAdd = jest.fn();
const mockRemove = jest.fn();

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: object) => <View {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  };
});

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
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
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({ can: mockCan, canSomewhere: mockCan, isReady: true }),
}));
jest.mock('@/lib/api/staff-assignments', () => ({
  fetchMyAssignedWork: (...args: unknown[]) => mockWork(...args),
  addMyTimeAway: (...args: unknown[]) => mockAdd(...args),
  removeMyTimeAway: (...args: unknown[]) => mockRemove(...args),
}));

const work = {
  families: [
    {
      familyId: 'f1',
      displayName: 'Rivera family',
      role: 'lead',
      guardians: [{ accountId: 'a1', displayName: 'Ana' }],
    },
  ],
  classrooms: [
    {
      learningSpaceId: 'l1',
      title: 'Algebra',
      subject: 'Math',
      role: 'team',
      channelId: 'c1',
    },
    {
      learningSpaceId: 'l2',
      title: 'Closed class',
      subject: null,
      role: 'team',
      channelId: null,
    },
  ],
  openRequests: 0,
  away: [{ id: 'w1', from: '2026-12-24', to: '2027-01-02' }],
  canAssign: false,
};

let client: QueryClient;
function show(node: React.ReactElement) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

afterEach(() => client?.clear());
beforeEach(() => {
  jest.clearAllMocks();
  mockFlag.mockReturnValue(true);
  mockCan.mockReturnValue(true);
  mockWork.mockResolvedValue(work);
});

it('opens a family’s requests and a classroom’s conversation', async () => {
  show(<AssignmentsScreen />);
  fireEvent.press(await screen.findByLabelText('Rivera family, Ana, Lead'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/support',
    params: { familyId: 'f1', familyName: 'Rivera family' },
  });
  fireEvent.press(screen.getByLabelText('Algebra, Math, Team'));
  expect(mockPush).toHaveBeenCalledWith('/spaces/c1');
});

it('opens the History of a family or classroom the reader can open', async () => {
  mockCan.mockImplementation((key: string) => key !== 'support.answer');
  show(<AssignmentsScreen />);
  fireEvent.press(await screen.findByLabelText('History of Rivera family'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/history',
    params: { target: 'family', id: 'f1', title: 'Rivera family' },
  });
  fireEvent.press(screen.getByLabelText('History of Algebra'));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/history',
    params: { target: 'classroom', id: 'l1', title: 'Algebra' },
  });
});

it('offers no History without the activity history flag', async () => {
  mockFlag.mockImplementation((key: string) => key !== 'enable-activity-history');
  show(<AssignmentsScreen />);
  expect(await screen.findByText('Algebra')).toBeTruthy();
  expect(screen.queryByText('History')).toBeNull();
});

it('lists, without opening, what the role can’t open', async () => {
  mockCan.mockReturnValue(false);
  show(<AssignmentsScreen />);
  fireEvent.press(await screen.findByLabelText('Rivera family, Ana, Lead'));
  fireEvent.press(screen.getByLabelText('Closed class, Team'));
  expect(mockPush).not.toHaveBeenCalled();
});

it('leaves out a list the role can’t see', async () => {
  mockWork.mockResolvedValue({ ...work, families: null });
  show(<AssignmentsScreen />);
  expect(await screen.findByText('Algebra')).toBeTruthy();
  expect(screen.queryByText('Families')).toBeNull();
});

it('asks for nothing while the flag is off', () => {
  mockFlag.mockReturnValue(false);
  show(
    <>
      <AssignmentsScreen />
      <AssignedWorkRow />
    </>,
  );
  expect(screen.getByText("This isn't available yet.")).toBeTruthy();
  expect(mockWork).not.toHaveBeenCalled();
});

it('is reached from Home by staff with something assigned', async () => {
  show(<AssignedWorkRow />);
  fireEvent.press(
    await screen.findByLabelText('My families and classrooms, 1 family · 2 classrooms'),
  );
  expect(mockPush).toHaveBeenCalledWith('/assignments');
});

it('sets and removes the reader’s own time away', async () => {
  mockAdd.mockRejectedValueOnce(new Error('Choose a last day that hasn’t passed'));
  mockAdd.mockResolvedValue([]);
  mockRemove.mockResolvedValue([]);
  show(<AssignmentsScreen />);
  fireEvent.press(await screen.findByText('Add time away'));
  const pick = (label: string, date: Date) =>
    fireEvent(screen.getByLabelText(label), 'change', { type: 'set' }, date);
  // Late evening here is the same day here, whatever it is in UTC.
  pick('First day away', new Date(2030, 0, 10, 23, 30));
  fireEvent.press(screen.getByText('Save time away'));
  // A refused change stays on screen to be tried again.
  expect(await screen.findByText('Choose a last day that hasn’t passed')).toBeTruthy();
  pick('Last day away', new Date(2030, 0, 12, 23, 30));
  fireEvent.press(screen.getByText('Save time away'));
  await screen.findByText('Add time away');
  expect(mockAdd.mock.calls).toEqual([
    [{ orgId: 'org-1', from: '2030-01-10', to: '2030-01-10' }],
    [{ orgId: 'org-1', from: '2030-01-10', to: '2030-01-12' }],
  ]);
  expect(mockWork).toHaveBeenCalledTimes(2);
  fireEvent.press(screen.getByLabelText('Remove Dec 24, 2026 to Jan 2, 2027'));
  await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('org-1', 'w1'));
});
