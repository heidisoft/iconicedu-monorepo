import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockRunReplay = jest.fn();
let mockTourReplays: Array<{
  kind: string;
  label: string;
  description: string;
  run: () => void;
}> = [];
const mockSignOut = jest.fn();
const mockSwitchFamilyView = jest.fn();

jest.mock('expo-constants', () => ({
  default: {
    expoConfig: {
      name: 'ICONIC Academy',
      version: '0.1.0',
      runtimeVersion: '1.0.0',
      extra: {
        appEnv: 'test',
        gitCommit: 'abcdef1',
      },
    },
    nativeAppVersion: '0.1.0',
    nativeBuildVersion: '1',
  },
}));

jest.mock('expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'test',
  updateId: 'update-123456',
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    navigate: mockNavigate,
  }),
}));

jest.mock('@/components/tour/use-screen-tour', () => ({
  useScreenTour: () => {},
  useTourReplays: () => mockTourReplays,
}));

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'parent@example.com' },
    signOut: mockSignOut,
  }),
}));

jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => ({
    familySwitchOptions: [
      {
        profileId: 'guardian-profile',
        kind: 'guardian',
        label: 'Parent',
        displayName: 'Parent One',
        isActive: true,
        isParentOption: true,
      },
      {
        profileId: 'child-profile',
        kind: 'child',
        label: 'Student',
        displayName: 'Child One',
        isActive: false,
        isParentOption: false,
      },
    ],
    switchFamilyView: mockSwitchFamilyView,
    isViewingAsChild: false,
  }),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      pageBg: '#ffffff',
      bg: '#ffffff',
      border: '#e5e7eb',
      card: '#ffffff',
      text: '#111827',
      textMuted: '#6b7280',
      textFaint: '#9ca3af',
      teal: '#0f766e',
      tealBg: '#ecfeff',
      red: '#dc2626',
    },
  }),
}));

jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({
    data: { id: 'account-1', org_id: 'org-1', primary_role: 'guardian' },
    isPending: false,
    refetch: jest.fn(),
  }),
}));

let mockBillingFamilies: unknown = null;
const mockUseBillingFamilies = jest.fn((_orgId: unknown, _enabled: unknown) => ({
  data: mockBillingFamilies,
}));
jest.mock('@/hooks/use-billing-families', () => ({
  useBillingFamilies: (orgId: unknown, enabled: unknown) =>
    mockUseBillingFamilies(orgId, enabled),
}));
const mockUseTutorTeaching = jest.fn((_orgId: unknown, _enabled: unknown) => ({
  data: false,
}));
jest.mock('@/hooks/use-tutor-teaching', () => ({
  useTutorTeaching: (orgId: unknown, enabled: unknown) =>
    mockUseTutorTeaching(orgId, enabled),
}));

let mockCommunityOn = false;
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({
    can: () => false,
    hasAddOn: (key: string) => key === 'community_channels' && mockCommunityOn,
    isReady: true,
  }),
}));

jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({
    data: {
      id: 'guardian-profile',
      kind: 'guardian',
      display_name: 'Parent One',
      first_name: 'Parent',
      avatar_url: null,
      avatar_seed: 'seed-1',
      ui_theme_key: null,
    },
    isPending: false,
    refetch: jest.fn(),
  }),
}));

jest.mock('@iconicedu/ui-native', () => ({
  BottomSheet: ({
    visible,
    children,
  }: {
    visible: boolean;
    children: React.ReactNode;
  }) => (visible ? <>{children}</> : null),
  Card: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SettingsRow: ({
    label,
    onPress,
    trailing,
  }: {
    label: string;
    onPress?: () => void;
    trailing?: React.ReactNode;
  }) => {
    const { TouchableOpacity, Text } = require('react-native');
    return (
      <TouchableOpacity onPress={onPress} accessibilityRole="button">
        <Text>{label}</Text>
        {trailing}
      </TouchableOpacity>
    );
  },
}));

jest.mock('@/lib/header-surface', () => ({
  createHeaderSurface: () => ({}),
}));

jest.mock('@/components/skeletons', () => ({
  ProfileSkeleton: () => {
    const { Text } = require('react-native');
    return <Text>loading</Text>;
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('lucide-react-native', () => {
  const { Text } = require('react-native');
  const Icon = ({ size }: { size?: number }) => <Text>{`icon-${size ?? 0}`}</Text>;
  return {
    User: Icon,
    Mail: Icon,
    Sun: Icon,
    MapPin: Icon,
    Bell: Icon,
    Users: Icon,
    Shield: Icon,
    LogOut: Icon,
    ArrowRightLeft: Icon,
    Check: Icon,
    ChevronRight: Icon,
    Compass: Icon,
    GraduationCap: Icon,
    Home: Icon,
    MessageCircle: Icon,
    CreditCard: Icon,
    CalendarPlus: Icon,
    Hash: Icon,
    History: Icon,
    LifeBuoy: Icon,
  };
});

import AccountScreen from './account';

describe('AccountScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTourReplays = [];
    mockCommunityOn = false;
  });

  it('renders the family switch row above personal and opens the same switch drawer as home', () => {
    render(<AccountScreen />);

    expect(screen.queryByText('Family View')).toBeNull();
    expect(screen.getByText('Switch to child account')).toBeTruthy();
    expect(screen.getByText('Personal')).toBeTruthy();
    expect(screen.getByText('ICONIC Academy v0.1.0')).toBeTruthy();
    expect(screen.getByText('update update-1')).toBeTruthy();

    fireEvent.press(screen.getByText('Switch to child account'));

    expect(screen.getByText('View as')).toBeTruthy();
    expect(
      screen.getByText('Switch between your parent view and linked child accounts.'),
    ).toBeTruthy();
    expect(screen.getAllByText('Parent One').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Child One').length).toBeGreaterThan(0);
  });

  it('routes Privacy & Data to the privacy data screen', () => {
    render(<AccountScreen />);

    fireEvent.press(screen.getByText('Privacy & Data'));

    expect(mockPush).toHaveBeenCalledWith('/(app)/settings/privacy-data');
  });

  it('shows Book a class and Billing only when the organization has booking', () => {
    mockBillingFamilies = null;
    const { unmount } = render(<AccountScreen />);
    expect(screen.queryByText('Billing')).toBeNull();
    expect(mockUseBillingFamilies).toHaveBeenCalledWith('org-1', true);
    unmount();

    mockBillingFamilies = { families: [], orgSlug: 'iconic-academy' };
    render(<AccountScreen />);
    fireEvent.press(screen.getByText('Book a class'));
    expect(mockPush).toHaveBeenCalledWith('/(app)/billing/book');
    fireEvent.press(screen.getByText('Billing'));
    expect(mockPush).toHaveBeenCalledWith('/(app)/billing');
    mockBillingFamilies = null;
  });

  it('opens support requests, and offers Browse channels only with its add-on', () => {
    const { unmount } = render(<AccountScreen />);
    expect(screen.queryByText('Browse channels')).toBeNull();
    fireEvent.press(screen.getByText('Support requests'));
    expect(mockPush).toHaveBeenCalledWith('/support');
    unmount();

    mockCommunityOn = true;
    render(<AccountScreen />);
    fireEvent.press(screen.getByText('Browse channels'));
    expect(mockPush).toHaveBeenCalledWith('/channels-browse');
  });

  it('shows Teaching only to a tutor whose organization has booking on', () => {
    render(<AccountScreen />);
    // The mocked profile is a guardian, so the tutor check is not even asked.
    expect(mockUseTutorTeaching).toHaveBeenCalledWith('org-1', false);
    expect(screen.queryByText('Availability, away times and rates')).toBeNull();
  });

  it('hides Help when no tour applies', () => {
    render(<AccountScreen />);
    expect(screen.queryByText('Show me around the app')).toBeNull();
  });

  it('opens the guides from one row and starts the chosen one after the sheet closes', () => {
    mockTourReplays = [
      ['home', 'Your home screen', 'Upcoming and completed classes, and getting help'],
      ['messages', 'Messages', 'Chatting with your tutor and classes'],
      ['notifications', 'Notifications', 'Opening updates and sorting them by type'],
      ['account', 'Your account', 'Updating your profile and finding these guides again'],
      ['classroom', 'Classrooms', 'Chatting, sharing files and joining a live class'],
    ].map(([kind, label, description]) => ({
      kind,
      label,
      description,
      run: () => mockRunReplay(label),
    }));
    render(<AccountScreen />);

    expect(screen.getByText('Help')).toBeTruthy();
    expect(screen.queryByText('Your home screen')).toBeNull();

    fireEvent.press(screen.getByText('Show me around the app'));
    expect(
      screen.getByText('Pick a part of the app for a quick guided tour.'),
    ).toBeTruthy();
    expect(screen.getByText('Your home screen')).toBeTruthy();
    expect(
      screen.getByText('Chatting, sharing files and joining a live class'),
    ).toBeTruthy();

    fireEvent.press(screen.getByLabelText(/^Classrooms\./));
    expect(screen.queryByText('Your home screen')).toBeNull();
    expect(mockRunReplay).toHaveBeenCalledWith('Classrooms');
    expect(mockRunReplay).toHaveBeenCalledTimes(1);
  });
});
