import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockReplayTour = jest.fn();
let mockTourAvailable = false;
const mockReplayClassroomTour = jest.fn();
let mockClassroomTourAvailable = false;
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

jest.mock('@/components/tour/use-welcome-tour', () => ({
  useWelcomeTourReplay: () => ({ available: mockTourAvailable, replay: mockReplayTour }),
}));

jest.mock('@/components/tour/use-classroom-tour', () => ({
  useClassroomTourReplay: () => ({
    available: mockClassroomTourAvailable,
    replay: mockReplayClassroomTour,
  }),
}));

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
    data: { id: 'account-1', primary_role: 'guardian' },
    isPending: false,
    refetch: jest.fn(),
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
    Compass: Icon,
    GraduationCap: Icon,
  };
});

import AccountScreen from './account';

describe('AccountScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTourAvailable = false;
    mockClassroomTourAvailable = false;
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

  it('hides Help when no app tour applies', () => {
    render(<AccountScreen />);
    expect(screen.queryByText('Take the app tour')).toBeNull();
  });

  it('replays the app tour from Home', () => {
    mockTourAvailable = true;
    render(<AccountScreen />);

    fireEvent.press(screen.getByText('Take the app tour'));

    expect(mockNavigate).toHaveBeenCalledWith('/(app)/(tabs)');
    expect(mockReplayTour).toHaveBeenCalledTimes(1);
  });

  it('replays the classroom tour when a classroom exists', () => {
    mockTourAvailable = true;
    mockClassroomTourAvailable = true;
    render(<AccountScreen />);

    fireEvent.press(screen.getByText('How classrooms work'));

    expect(mockReplayClassroomTour).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Take the app tour')).toBeTruthy();
  });
});
