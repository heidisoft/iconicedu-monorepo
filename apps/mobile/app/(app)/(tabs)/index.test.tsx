import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockReferralEnabled = true;
let mockCompletedSessionsListEnabled = false;
let mockCompletionSummary = { completed: 7, pending: 2 };
// ADR-040 §8: the organization has every add-on on.
jest.mock('@/hooks/use-org-permissions', () => ({
  useOrgPermissions: () => ({
    can: () => false,
    canSomewhere: () => false,
    hasAddOn: () => true,
    isReady: true,
  }),
}));

jest.mock('@/hooks/use-mobile-feature-flag', () => ({
  useMobileFeatureFlag: (key: string) =>
    key === 'enable-mobile-completed-sessions-list'
      ? mockCompletedSessionsListEnabled
      : mockReferralEnabled,
}));
let mockViewingAsChild = false;
let mockHasChild = false;
const mockSubmitClassRequest = jest.fn();
jest.mock('@/lib/api/queries', () => ({
  ...jest.requireActual('@/lib/api/queries'),
  submitClassRequest: (...args: unknown[]) => mockSubmitClassRequest(...args),
}));
let mockProfileKind = 'guardian';
let mockSupportChannel: { id: string; topic: string } | null = null;
const mockParentTiles = jest.fn(
  (_props: {
    orgId: string;
    accountId: string;
    onAddChild: () => void;
    onRefer?: () => void;
    onRequestClass?: () => void;
    onSuggestionDismissed?: () => void;
  }) => null,
);
const mockFamilyActions = jest.fn(
  (_props: {
    highlight?: number;
    referralsEnabled?: boolean;
    onAddChild: () => void;
    onRefer?: () => void;
    onRequestClass?: () => void;
  }) => null,
);
jest.mock('@/components/home/assigned-work-row', () => ({
  AssignedWorkRow: () => {
    const { Text } = require('react-native');
    return <Text>Assigned work row</Text>;
  },
}));
jest.mock('@/components/home/family-contacts-card', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    FamilyContactsCard: () => <Text>Your contact card</Text>,
    FamilyContactButton: ({ fallback }: { fallback: React.ReactNode }) => (
      <>
        <Text>Ask Marc</Text>
        {fallback}
      </>
    ),
  };
});
jest.mock('@/components/home/family-actions-tile', () => ({
  FamilyActionsTile: (props: Parameters<typeof mockFamilyActions>[0]) => {
    const { Text } = require('react-native');
    mockFamilyActions(props);
    return <Text>Permanent family actions tile</Text>;
  },
}));
jest.mock('@/components/home/parent-home-tiles', () => ({
  ParentHomeTiles: (props: Parameters<typeof mockParentTiles>[0]) => {
    const { Text } = require('react-native');
    mockParentTiles(props);
    return <Text>Family suggestions tile</Text>;
  },
}));
jest.mock('@/components/home/parent-referral-explainer', () => ({
  ParentReferralExplainer: ({
    orgId,
    onClose,
  }: {
    orgId: string;
    onClose: () => void;
  }) => {
    const { Text, Pressable, View } = require('react-native');
    return (
      <View>
        <Text>Referral explainer for {orgId}</Text>
        <Pressable accessibilityLabel="Close mock referral explainer" onPress={onClose} />
      </View>
    );
  },
}));
jest.mock('@/components/home/family-action-explainer', () => ({
  FamilyActionExplainer: ({
    kind,
    onContinue,
    onClose,
    onInvite,
  }: {
    kind: string;
    onContinue: () => void;
    onClose: () => void;
    onInvite: () => void;
  }) => {
    const { Text, Pressable, View } = require('react-native');
    return (
      <View>
        <Text>{`Introduction: ${kind}`}</Text>
        <Pressable accessibilityLabel="Continue family introduction" onPress={onContinue}>
          <Text>Continue</Text>
        </Pressable>
        <Pressable accessibilityLabel="Close family introduction" onPress={onClose}>
          <Text>Close</Text>
        </Pressable>
        <Pressable accessibilityLabel="Invite from introduction" onPress={onInvite}>
          <Text>Invite</Text>
        </Pressable>
      </View>
    );
  },
}));
const mockInvalidateQueries = jest.fn(() => Promise.resolve());
const mockRefetchAccount = jest.fn(() => Promise.resolve());
const mockRefetchProfile = jest.fn(() => Promise.resolve());
const mockRefetchSessions = jest.fn(() => Promise.resolve());
const mockRefetchLearningSpaces = jest.fn(() => Promise.resolve());
const mockRefetchSupportChannel = jest.fn(() => Promise.resolve());
const mockRefetchOrgSchedules = jest.fn(() => Promise.resolve());
const mockRouterPush = jest.fn();
const mockRefetchCompletedSessions = jest.fn(() => Promise.resolve());

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useIsFocused: () => true,
    useFocusEffect: (callback: () => void | (() => void)) => {
      React.useEffect(() => callback(), [callback]);
    },
  };
});

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mockInvalidateQueries,
  }),
  useQuery: () => ({
    data: [],
    isPending: false,
    refetch: mockRefetchOrgSchedules,
  }),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockRouterPush,
  }),
}));

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({
    user: { id: 'auth-user-1', email: 'parent@example.com' },
  }),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      pageBg: '#ffffff',
      bg: '#ffffff',
      border: '#e5e7eb',
      card: '#ffffff',
      inputBg: '#f9fafb',
      text: '#111827',
      textMuted: '#6b7280',
      textFaint: '#9ca3af',
      teal: '#0f766e',
      tealBg: '#ecfeff',
      tealFg: '#ffffff',
      red: '#dc2626',
    },
  }),
}));

jest.mock('@/providers/family-view-provider', () => ({
  useFamilyView: () => ({
    familySwitchOptions: mockHasChild
      ? [
          {
            kind: 'child',
            profileId: 'child-1',
            displayName: 'Child One',
            label: 'Child One',
          },
        ]
      : [],
    switchFamilyView: jest.fn(),
    isViewingAsChild: mockViewingAsChild,
    guardianProfileId: 'guardian-profile',
    guardianAccountId: 'account-1',
  }),
}));

jest.mock('@/hooks/use-account', () => ({
  useAccount: () => ({
    data: {
      id: 'account-1',
      org_id: 'org-1',
      primary_role: 'guardian',
    },
    isPending: false,
    isError: false,
    refetch: mockRefetchAccount,
  }),
}));

jest.mock('@/hooks/use-profile', () => ({
  useProfile: () => ({
    data: {
      id: 'profile-1',
      kind: mockProfileKind,
      first_name: 'Parent',
      last_name: 'One',
      display_name: 'Parent One',
      timezone: 'America/New_York',
      avatar_url: null,
      avatar_seed: 'seed-1',
      ui_theme_key: null,
    },
    isPending: false,
    isError: false,
    refetch: mockRefetchProfile,
  }),
}));

let mockUpcomingSessions: unknown[] = [];
jest.mock('@/hooks/use-upcoming-sessions', () => ({
  useUpcomingSessions: () => ({
    sessions: mockUpcomingSessions,
    isPending: false,
    isError: false,
    refetch: mockRefetchSessions,
  }),
}));

const mockMenuFor = jest.fn();
jest.mock('@/components/lessons/lesson-changes', () => ({
  useLessonChanges: () => ({ menuFor: mockMenuFor, sheets: null }),
}));

jest.mock('@/hooks/use-completed-sessions', () => ({
  useCompletedSessions: () => ({
    sessions: [{ id: 'completion-1' }],
    summary: mockCompletionSummary,
    isOrgAdminView: false,
    isPending: false,
    refetch: mockRefetchCompletedSessions,
  }),
}));

jest.mock('@/components/sessions/session-completed-carousel', () => ({
  SessionCompletedCarousel: ({ sessions }: { sessions: unknown[] }) => {
    const { Text } = require('react-native');
    return <Text>{`completed-carousel:${sessions.length}`}</Text>;
  },
}));

jest.mock('@/hooks/use-family-links', () => ({
  useFamilyLinks: () => ({
    childProfiles: [],
  }),
}));

jest.mock('@/hooks/use-learning-spaces', () => ({
  useLearningSpaces: () => ({
    data: [],
    isPending: false,
    refetch: mockRefetchLearningSpaces,
  }),
}));

jest.mock('@/hooks/use-support-channel', () => ({
  useSupportChannel: () => ({
    data: mockSupportChannel,
    isPending: false,
    refetch: mockRefetchSupportChannel,
  }),
}));

jest.mock('@/components/sessions/session-card', () => ({
  SessionCard: () => null,
}));

jest.mock('@/components/support/app-support-footer', () => ({
  AppSupportFooter: () => null,
}));

jest.mock('@/components/errors/query-error', () => ({
  QueryError: () => null,
}));

jest.mock('@/components/skeletons/pulse-box', () => ({
  PulseBox: () => null,
}));

jest.mock('@iconicedu/ui-native', () => ({
  BottomSheet: ({
    children,
    visible,
  }: {
    children: React.ReactNode;
    visible: boolean;
  }) => (visible ? <>{children}</> : null),
  Card: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  IconButton: () => null,
  SiteLogo: () => null,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  SafeAreaProvider: require('react-native').View,
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('lucide-react-native', () => {
  const { Text } = require('react-native');
  const Icon = ({ size }: { size?: number }) => <Text>{`icon-${size ?? 0}`}</Text>;
  return {
    BookOpen: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    X: Icon,
    Search: Icon,
    CalendarClock: Icon,
    CalendarCheck: Icon,
    CalendarDays: Icon,
    BookOpenCheck: Icon,
    Users: Icon,
    LayoutGrid: Icon,
    LifeBuoy: Icon,
    ArrowRightLeft: Icon,
    Check: Icon,
    Sparkles: Icon,
  };
});

import HomeScreen from './index';

describe('HomeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockViewingAsChild = false;
    mockProfileKind = 'guardian';
    mockReferralEnabled = true;
    mockCompletedSessionsListEnabled = false;
    mockCompletionSummary = { completed: 7, pending: 2 };
    mockSupportChannel = null;
    mockUpcomingSessions = [];
  });

  it('labels the upcoming section "Next up" when no sessions are scheduled next week', () => {
    const screen = render(<HomeScreen />);

    expect(screen.getByText('Next up')).toBeTruthy();
    // Only the Upcoming Sessions overview tile caption still reads "Next week".
    expect(screen.getAllByText('Next week')).toHaveLength(1);
  });

  it('labels the upcoming section "Next week" when sessions are scheduled next week', () => {
    mockUpcomingSessions = [
      {
        id: 'next-week-session',
        startAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        status: 'scheduled',
      },
    ];
    const screen = render(<HomeScreen />);

    // Section label plus the Upcoming Sessions overview tile caption.
    expect(screen.getAllByText('Next week')).toHaveLength(2);
    expect(screen.queryByText('Next up')).toBeNull();
  });

  it('keeps the contact card while no lessons are coming (ADR-040 §9)', () => {
    const screen = render(<HomeScreen />);
    expect(screen.getByText('Your contact card')).toBeTruthy();
    expect(screen.queryByText('Ask Marc')).toBeNull();
  });

  it('moves the contact to the top right once lessons are coming (ADR-040 §9)', () => {
    mockUpcomingSessions = [
      {
        id: 'session-1',
        startAt: new Date(Date.now() + 86_400_000).toISOString(),
        status: 'scheduled',
      },
    ];
    const screen = render(<HomeScreen />);
    expect(screen.getByText('Ask Marc')).toBeTruthy();
    expect(screen.queryByText('Your contact card')).toBeNull();
  });

  it('refreshes home data when the tab receives focus', async () => {
    render(<HomeScreen />);

    await waitFor(() => expect(mockRefetchAccount).toHaveBeenCalledTimes(1));
    expect(mockRefetchProfile).toHaveBeenCalledTimes(1);
    expect(mockRefetchSessions).toHaveBeenCalledTimes(1);
    expect(mockRefetchLearningSpaces).toHaveBeenCalledTimes(1);
    expect(mockRefetchSupportChannel).toHaveBeenCalledTimes(1);
    expect(mockRefetchOrgSchedules).toHaveBeenCalledTimes(1);
    expect(mockRefetchCompletedSessions).toHaveBeenCalledTimes(1);
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ['familyLinks', 'org-1', 'account-1'],
    });
  });

  it('shows the session completion summary tile and the recently completed carousel', () => {
    const screen = render(<HomeScreen />);

    expect(screen.getByText('Sessions completed')).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Session completion summary. 7 sessions completed, 2 awaiting confirmation.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('completed-carousel:1')).toBeTruthy();
    expect(screen.queryByText('Completed Classes')).toBeNull();
  });

  it.each([
    [7, ['home-sessions-completed-tile', 'home-upcoming-sessions-tile']],
    [1, ['home-upcoming-sessions-tile', 'home-sessions-completed-tile']],
    [0, ['home-upcoming-sessions-tile', 'home-sessions-completed-tile']],
  ])('with %i completed sessions, orders the overview tiles %j', (completed, order) => {
    mockCompletionSummary = { completed, pending: 0 };
    const screen = render(<HomeScreen />);

    const tiles = screen.getAllByTestId(
      /^home-(upcoming-sessions|sessions-completed)-tile$/,
    );
    expect(tiles.map((tile) => tile.props.testID)).toEqual(order);
  });

  it('keeps the Sessions completed tile inert while the list flag is off', () => {
    const screen = render(<HomeScreen />);

    fireEvent.press(screen.getByTestId('home-sessions-completed-tile'));

    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('home-sessions-review-pending')).toBeNull();
  });

  describe('with the completed sessions list flag on', () => {
    beforeEach(() => {
      mockCompletedSessionsListEnabled = true;
    });

    it('moves recently completed sessions off Home', () => {
      const screen = render(<HomeScreen />);

      expect(screen.queryByText(/^completed-carousel:/)).toBeNull();
      expect(screen.queryByText('Recently completed')).toBeNull();
    });

    it('opens the completed tab from the count', () => {
      const screen = render(<HomeScreen />);

      fireEvent.press(screen.getByTestId('home-sessions-completed-open'));

      expect(mockRouterPush).toHaveBeenCalledWith('/(app)/sessions/completed');
    });

    it('opens the pending tab from the confirmation text', () => {
      const screen = render(<HomeScreen />);

      expect(screen.queryByText('Review')).toBeNull();
      fireEvent.press(screen.getByLabelText('2 sessions need your confirmation'));

      expect(mockRouterPush).toHaveBeenCalledWith({
        pathname: '/(app)/sessions/completed',
        params: { tab: 'pending' },
      });
    });

    it('uses singular wording for one pending session', () => {
      mockCompletionSummary = { completed: 3, pending: 1 };
      const screen = render(<HomeScreen />);

      expect(screen.getByLabelText('1 session needs your confirmation')).toBeTruthy();
    });

    it('shows a caught-up note instead of an action when nothing is pending', () => {
      mockCompletionSummary = { completed: 3, pending: 0 };
      const screen = render(<HomeScreen />);

      expect(screen.queryByTestId('home-sessions-review-pending')).toBeNull();
      expect(screen.getByText('All caught up')).toBeTruthy();
    });
  });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockViewingAsChild = false;
  mockProfileKind = 'guardian';
  mockReferralEnabled = true;
  mockSupportChannel = null;
  mockHasChild = false;
  mockSubmitClassRequest.mockResolvedValue({
    success: true,
    channelId: 'request-channel',
  });
});
it('opens the Add Child introduction before the existing form', () => {
  const view = render(<HomeScreen />);
  const props = mockParentTiles.mock.calls.at(-1)![0];
  expect(props).toMatchObject({ orgId: 'org-1', accountId: 'account-1' });
  act(() => props.onAddChild());
  expect(mockRouterPush).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Continue family introduction'));
  expect(mockRouterPush).toHaveBeenCalledWith('/(app)/settings/child');
});
it.each(['child', 'educator', 'staff', 'admin'])(
  'hides parent promotions from %s profiles',
  (kind) => {
    mockProfileKind = kind;
    render(<HomeScreen />);
    expect(mockParentTiles).not.toHaveBeenCalled();
    expect(mockFamilyActions).not.toHaveBeenCalled();
  },
);
it('hides parent promotions while viewing a child', () => {
  mockViewingAsChild = true;
  render(<HomeScreen />);
  expect(mockParentTiles).not.toHaveBeenCalled();
});

it('opens the reward explainer before sharing or navigation', () => {
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onRefer!());
  expect(view.getByText('Referral explainer for org-1')).toBeTruthy();
  expect(mockRouterPush).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Close mock referral explainer'));
  expect(view.queryByText('Referral explainer for org-1')).toBeNull();
});
it('places family suggestions before the other Overview tiles', () => {
  const view = render(<HomeScreen />);
  const suggestions = view.getByText('Family suggestions tile');
  const upcoming = view.getByText('Upcoming Sessions');
  let row = suggestions.parent;
  while (row && row.findAll((node) => node === upcoming).length === 0) row = row.parent;
  expect(row?.findAll((node) => node === suggestions || node === upcoming)[0]).toBe(
    suggestions,
  );
});

it('keeps Add Child available but provides no referral action when referrals are off', () => {
  mockReferralEnabled = false;
  const view = render(<HomeScreen />);
  const props = mockParentTiles.mock.calls.at(-1)![0];
  expect(props.onRefer).toBeUndefined();
  act(() => props.onAddChild());
  expect(mockRouterPush).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('Continue family introduction'));
  expect(mockRouterPush).toHaveBeenCalledWith('/(app)/settings/child');
  expect(view.queryByText('Referral explainer for org-1')).toBeNull();
});
it('closes an open referral explainer when the flag turns off', () => {
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onRefer!());
  expect(view.getByText('Referral explainer for org-1')).toBeTruthy();
  mockReferralEnabled = false;
  view.rerender(<HomeScreen />);
  expect(view.queryByText('Referral explainer for org-1')).toBeNull();
  mockReferralEnabled = true;
  view.rerender(<HomeScreen />);
  expect(view.queryByText('Referral explainer for org-1')).toBeNull();
});

it('opens booking, where classes are booked or requested, from the class suggestion', () => {
  mockHasChild = true;
  mockReferralEnabled = false;
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onRequestClass!());
  expect(mockRouterPush).toHaveBeenCalledWith('/(app)/billing/book');
  expect(view.queryByText('Introduction: class')).toBeNull();
  expect(mockSubmitClassRequest).not.toHaveBeenCalled();
});
it('does not offer the class request slide until there is a student', () => {
  render(<HomeScreen />);
  expect(mockParentTiles.mock.calls.at(-1)![0].onRequestClass).toBeUndefined();
});

it('can dismiss an introduction without navigating or creating anything', () => {
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onAddChild());
  fireEvent.press(view.getByLabelText('Close family introduction'));
  expect(view.queryByText('Introduction: child')).toBeNull();
  expect(mockRouterPush).not.toHaveBeenCalled();
  expect(mockSubmitClassRequest).not.toHaveBeenCalled();
});
it('offers the original email invite from the Add child introduction', () => {
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onAddChild());
  fireEvent.press(view.getByLabelText('Invite from introduction'));
  expect(mockRouterPush).toHaveBeenCalledWith('/(app)/settings/invite-child');
});
it('clears the introduction when switching to a child view', () => {
  const view = render(<HomeScreen />);
  act(() => mockParentTiles.mock.calls.at(-1)![0].onAddChild());
  mockViewingAsChild = true;
  view.rerender(<HomeScreen />);
  mockViewingAsChild = false;
  view.rerender(<HomeScreen />);
  expect(view.queryByText('Introduction: child')).toBeNull();
  expect(mockRouterPush).not.toHaveBeenCalled();
});

it('keeps the carousel in place after dismissal and highlights the permanent last tile without scrolling', async () => {
  const endScroll = jest.spyOn(
    require('react-native').ScrollView.prototype,
    'scrollToEnd',
  );
  const view = render(<HomeScreen />);
  const row = view.getByTestId('home-overview-row');
  const tiles = row
    .findAll((node) => node.type === require('react-native').Text)
    .map((node) => node.props.children);
  expect(tiles.at(-1)).toBe('Permanent family actions tile');
  expect(mockFamilyActions.mock.calls.at(-1)![0].highlight).toBe(0);
  await act(async () => mockParentTiles.mock.calls.at(-1)![0].onSuggestionDismissed!());
  expect(mockFamilyActions.mock.calls.at(-1)![0].highlight).toBe(1);
  expect(endScroll).not.toHaveBeenCalled();
  endScroll.mockRestore();
});
it('opens the child introduction and booking from the permanent family actions tile', () => {
  mockHasChild = true;
  const view = render(<HomeScreen />);
  act(() => mockFamilyActions.mock.calls.at(-1)![0].onAddChild());
  expect(view.getByText('Introduction: child')).toBeTruthy();
  fireEvent.press(view.getByLabelText('Close family introduction'));
  act(() => mockFamilyActions.mock.calls.at(-1)![0].onRequestClass!());
  expect(mockRouterPush).toHaveBeenCalledWith('/(app)/billing/book');
});
it('keeps referrals gated in the permanent action list', () => {
  mockReferralEnabled = false;
  render(<HomeScreen />);
  expect(mockFamilyActions.mock.calls.at(-1)![0].onRefer).toBeUndefined();
});
it('shows staff, and only staff, the way into what they look after', () => {
  mockProfileKind = 'staff';
  const staff = render(<HomeScreen />);
  expect(staff.getByText('Assigned work row')).toBeTruthy();
  staff.unmount();
  mockProfileKind = 'guardian';
  expect(render(<HomeScreen />).queryByText('Assigned work row')).toBeNull();
});
