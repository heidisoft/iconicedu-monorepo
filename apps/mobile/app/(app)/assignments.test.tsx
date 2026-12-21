import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AssignedWorkRow } from '@/components/home/assigned-work-row';
import AssignmentsScreen from './assignments';

const mockPush = jest.fn();
const mockFlag = jest.fn();
const mockWork = jest.fn();
const mockCan = jest.fn();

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
  useOrgPermissions: () => ({ can: mockCan, isReady: true }),
}));
jest.mock('@/lib/api/staff-assignments', () => ({
  fetchMyAssignedWork: (...args: unknown[]) => mockWork(...args),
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
