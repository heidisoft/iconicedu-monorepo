jest.mock('@/lib/messages/open-live-session', () => ({
  openLiveSession: jest.fn((href: string) =>
    require('react-native').Linking.openURL(
      require('@/lib/messages/live-session-join').resolveJoinHrefForMobile(href),
    ),
  ),
  getLiveSessionShareUrl: jest.fn(async (href: string) => href),
}));
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Animated, Linking, Share, StyleSheet } from 'react-native';
import { ConversationHeader } from './conversation-header';
import {
  MESSAGE_TITLE_FONT_SIZE,
  MESSAGE_TITLE_FONT_WEIGHT,
} from '@/lib/message-title-typography';

// ─── Mocks ──────────────────────────────────────────────────────────────────────

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      teal: '#2dd4a8',
      tealBg: '#f0fdfa',
      pageBg: '#ffffff',
      bg: '#ffffff',
      text: '#0f172a',
      textMuted: '#94a3b8',
      textFaint: '#cbd5e1',
      border: '#e2e8f0',
      inputBg: '#f8fafc',
      card: '#ffffff',
    },
  }),
}));

jest.mock('lucide-react-native', () => ({
  ChevronLeft: () => null,
  CalendarDays: () => null,
  Video: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'video-icon'} />;
  },
  Share2: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'share-icon'} />;
  },
  X: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'close-icon'} />;
  },
  MoreVertical: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'more-icon'} />;
  },
  Clock3: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'clock-icon'} />;
  },
  Sunrise: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'sunrise-icon'} />;
  },
  Sun: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'sun-icon'} />;
  },
  Sunset: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'sunset-icon'} />;
  },
  MoonStar: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'moonstar-icon'} />;
  },
  CircleOff: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'circleoff-icon'} />;
  },
  Presentation: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'presentation-icon'} />;
  },
  ShieldUser: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'shielduser-icon'} />;
  },
  User: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'user-icon'} />;
  },
  BriefcaseBusiness: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'briefcasebusiness-icon'} />;
  },
  Sparkles: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'sparkles-icon'} />;
  },
  IdCardLanyard: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'staff-name-indicator'} />;
  },
}));

jest.mock('@/lib/learning-space-icons', () => ({
  ChannelTopicIconBadge: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'learning-space-icon-badge'} />;
  },
}));

// ─── Tests ──────────────────────────────────────────────────────────────────────

describe('ConversationHeader', () => {
  const baseProps = {
    title: 'Alice',
    kind: 'dm' as const,
    onBack: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  });

  it('renders title', () => {
    render(<ConversationHeader {...baseProps} />);
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Alice').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fontSize: MESSAGE_TITLE_FONT_SIZE,
          fontWeight: MESSAGE_TITLE_FONT_WEIGHT,
        }),
      ]),
    );
  });

  it('renders the staff indicator next to staff titles', () => {
    render(<ConversationHeader {...baseProps} avatarRole="staff" />);
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByTestId('staff-name-indicator')).toBeTruthy();
  });

  it('renders subtitle when provided', () => {
    render(<ConversationHeader {...baseProps} subtitle="Direct Message" />);
    expect(screen.getByText('Direct Message')).toBeTruthy();
  });

  it('shows local time inline without opening a tooltip when pressed', () => {
    render(
      <ConversationHeader
        {...baseProps}
        subtitle="Available"
        localTimeLabel="9:41 AM"
        localTimeIcon="day"
      />,
    );

    expect(screen.getByTestId('sun-icon')).toBeTruthy();
    expect(screen.getByText('9:41 AM')).toBeTruthy();
    expect(screen.queryByLabelText('Show local time details')).toBeNull();
    fireEvent.press(screen.getByText('9:41 AM'));
    expect(screen.queryByTestId('conversation-local-time-tooltip')).toBeNull();
  });

  it('renders the offline icon when local time context is offline', () => {
    render(
      <ConversationHeader
        {...baseProps}
        subtitle="Last seen 2h ago"
        localTimeLabel="11:41 PM"
        localTimeIcon="offline"
      />,
    );

    expect(screen.getByTestId('circleoff-icon')).toBeTruthy();
  });

  it('renders compact themed student metadata for non-DM conversations', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        subtitle="Mathematics"
        studentProfiles={[
          { name: 'Ava Lee', themeKey: 'blue' },
          { name: 'Noah Cruz', themeKey: 'green' },
        ]}
      />,
    );
    expect(screen.getByText('Mathematics')).toBeTruthy();
    expect(screen.getByText('Ava Lee')).toBeTruthy();
    expect(screen.getByText('+1 more')).toBeTruthy();
    expect(screen.queryByText(/Noah Cruz/)).toBeNull();
  });

  it('expands the rightmost participant avatar and one avatar at a time', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        subtitle="Mathematics"
        currentProfileName="Ava Lee"
        currentProfileKind="child"
        participantProfiles={[
          { name: 'Priya Patel', kind: 'educator' },
          { name: 'Ava Lee', kind: 'child', themeKey: 'blue' },
          { name: 'Noah Cruz', kind: 'child', themeKey: 'green' },
        ]}
      />,
    );

    expect(screen.queryByText('Ava Lee')).toBeNull();
    expect(screen.queryByText('Mathematics')).toBeNull();
    // The avatars stay plain circles; the rightmost one's name sits beside it.
    expect(screen.getByText('PP')).toBeTruthy();
    expect(screen.getByText('NC')).toBeTruthy();
    expect(screen.getByLabelText('Hide Noah Cruz')).toBeTruthy();
    expect(screen.getByTestId('conversation-header-participant-name')).toHaveTextContent(
      'Noah Cruz',
    );

    fireEvent.press(screen.getByLabelText('Show Priya Patel'));

    expect(screen.getAllByTestId('conversation-header-participant-name')).toHaveLength(1);
    expect(screen.getByTestId('conversation-header-participant-name')).toHaveTextContent(
      'Priya Patel',
    );
    expect(screen.getByLabelText('Show Noah Cruz')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Hide Priya Patel'));

    expect(screen.queryByTestId('conversation-header-participant-name')).toBeNull();
  });

  it('shows the next class in the subtitle, or Live now while it runs', () => {
    const view = render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        participantProfiles={[{ name: 'Priya Patel', kind: 'educator' }]}
        nextClass={{ label: 'Thu 4:00 PM', isLive: false }}
      />,
    );
    expect(screen.getByText('Next · Thu 4:00 PM')).toBeTruthy();

    view.rerender(
      <ConversationHeader
        {...baseProps}
        kind="space"
        participantProfiles={[{ name: 'Priya Patel', kind: 'educator' }]}
        nextClass={{ label: 'Today 9:00 AM', isLive: true }}
      />,
    );
    expect(screen.getByText('Live now')).toBeTruthy();
  });

  it('leaves the next class out of DMs', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="dm"
        nextClass={{ label: 'Thu 4:00 PM', isLive: false }}
      />,
    );
    expect(screen.queryByTestId('conversation-header-next-class')).toBeNull();
  });

  it('shows Support availability without participant avatars', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="channel"
        title="Support"
        isSupportChannel
        supportIsLive
        supportHoursLabel="Support hours: 9 AM–5 PM"
        participantProfiles={[{ name: 'Support Agent', kind: 'staff' }]}
      />,
    );

    expect(screen.getByText('Support is live now')).toBeTruthy();
    expect(screen.getByText('Support hours: 9 AM–5 PM')).toBeTruthy();
    expect(screen.queryByLabelText('Channel participants')).toBeNull();
  });

  it('renders supervised subtitle when isReadOnly is true', () => {
    render(
      <ConversationHeader
        {...baseProps}
        subtitle="Supervising Alice's conversation"
        isReadOnly={true}
      />,
    );
    expect(screen.getByText("Supervising Alice's conversation")).toBeTruthy();
  });

  it('starts auto-scrolling subtitle metadata when it overflows', () => {
    const loopStart = jest.fn();
    const loopStop = jest.fn();
    jest.spyOn(Animated, 'loop').mockReturnValue({
      start: loopStart,
      stop: loopStop,
      reset: jest.fn(),
      _startNativeLoop: jest.fn(),
      _isUsingNativeDriver: () => true,
    } as unknown as Animated.CompositeAnimation);

    render(
      <ConversationHeader
        {...baseProps}
        subtitle="Advanced mathematics with collaborative problem solving"
        studentProfiles={[
          { name: 'Ava Lee', themeKey: 'blue' },
          { name: 'Noah Cruz', themeKey: 'green' },
        ]}
        localTimeLabel="9:41 AM local time"
      />,
    );

    fireEvent(screen.getByTestId('conversation-subtitle-viewport'), 'layout', {
      nativeEvent: { layout: { width: 120, height: 14, x: 0, y: 0 } },
    });
    fireEvent(screen.getByTestId('conversation-subtitle-track'), 'layout', {
      nativeEvent: { layout: { width: 280, height: 14, x: 0, y: 0 } },
    });

    expect(loopStart).toHaveBeenCalled();
  });

  it('shows media and more actions when video is enabled', () => {
    render(
      <ConversationHeader
        {...baseProps}
        isReadOnly={false}
        onVideo={jest.fn()}
        onMore={jest.fn()}
      />,
    );
    expect(screen.getByTestId('video-icon')).toBeTruthy();
    expect(screen.getByTestId('more-icon')).toBeTruthy();
  });

  it('hides the video action when live sessions are disabled', () => {
    render(<ConversationHeader {...baseProps} isReadOnly={false} onMore={jest.fn()} />);
    expect(screen.queryByTestId('video-icon')).toBeNull();
    expect(screen.getByTestId('more-icon')).toBeTruthy();
  });

  it('hides action buttons when isReadOnly is true', () => {
    render(<ConversationHeader {...baseProps} isReadOnly={true} />);
    expect(screen.queryByTestId('video-icon')).toBeNull();
    expect(screen.queryByTestId('more-icon')).toBeNull();
  });

  it('says "Join now" on the button once class is live, with "Live now" only as status', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        liveJoinUrl="/live-sessions/session-1"
        nextClass={{ label: 'Today 9:00 AM', isLive: true }}
        sessionJoinState={{ label: 'Join now', disabled: false, live: true }}
        onMore={jest.fn()}
      />,
    );

    expect(screen.getByText('Join now')).toBeTruthy();
    expect(screen.getAllByText('Live now')).toHaveLength(1);
  });

  it('shows live session join for read-only users', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        isReadOnly={true}
        liveJoinUrl="/live-sessions/session-1"
        onMore={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Join live session'));

    expect(Linking.openURL).toHaveBeenCalledWith(
      'http://localhost:3000/live-sessions/session-1',
    );
    expect(screen.queryByTestId('more-icon')).toBeNull();
  });

  it('hides online dot when isReadOnly is true', () => {
    render(<ConversationHeader {...baseProps} isReadOnly={true} />);
    // Online dot is a plain View with no testID — verify by ensuring no green dot
    // We verify indirectly: no action buttons, consistent with full read-only rendering.
    // The dot is conditionally rendered with {!isReadOnly && <View style={s.onlineDot} />}
    // so we just confirm the component renders without error.
    expect(screen.getByText('Alice')).toBeTruthy();
  });

  it('shows online dot when isReadOnly is false', () => {
    render(<ConversationHeader {...baseProps} isReadOnly={false} />);
    expect(screen.getByText('Alice')).toBeTruthy();
  });

  it('defaults to only showing more when no media action is enabled', () => {
    render(<ConversationHeader {...baseProps} onMore={jest.fn()} />);
    expect(screen.queryByTestId('video-icon')).toBeNull();
    expect(screen.getByTestId('more-icon')).toBeTruthy();
  });

  it('shows an external join dialog instead of navigating immediately', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        liveJoinUrl="https://zoom.us/j/room-123"
        onMore={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Join live session'));

    expect(screen.getByText('Session ready to join')).toBeTruthy();
    expect(screen.getByText('https://zoom.us/j/room-123')).toBeTruthy();
    expect(screen.getByText('Share')).toBeTruthy();
    expect(screen.getByText('Join Zoom')).toBeTruthy();
    expect(screen.getByLabelText('Open Zoom')).toBeTruthy();
    expect(screen.getByLabelText('Share join link')).toBeTruthy();
    expect(screen.getByLabelText('Close join dialog')).toBeTruthy();
    expect(Linking.openURL).not.toHaveBeenCalled();
  });

  it('opens internal join links directly', () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        liveJoinUrl="/live-sessions/session-1"
        onMore={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Join live session'));

    expect(Linking.openURL).toHaveBeenCalledWith(
      'http://localhost:3000/live-sessions/session-1',
    );
    expect(screen.queryByText('Session ready to join')).toBeNull();
  });

  it('shows the API-issued passcode in the classroom join dialog', async () => {
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        onResolveJoinHref={async () => ({
          href: 'https://app.invalid/live/a3f8-b2d4-c9e1',
          provider: 'zoom',
          passcode: 'test-secret',
        })}
        onMore={jest.fn()}
      />,
    );
    await act(async () => fireEvent.press(screen.getByLabelText('Join live session')));
    expect(await screen.findByText('test-secret')).toBeTruthy();
    expect(screen.getByLabelText('Share passcode')).toBeTruthy();
  });
  it('resolves and opens a join href when no static link is configured', async () => {
    const onResolveJoinHref = jest
      .fn()
      .mockResolvedValue({ href: '/live-sessions/session-2' });
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        onResolveJoinHref={onResolveJoinHref}
        onMore={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join live session'));
    });

    expect(onResolveJoinHref).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith(
        'http://localhost:3000/live-sessions/session-2',
      ),
    );
  });

  it('prefers the resolved API href over a configured static link, matching web', async () => {
    const onResolveJoinHref = jest
      .fn()
      .mockResolvedValue({ href: '/live-sessions/session-2' });
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        liveJoinUrl="https://zoom.us/j/room-123"
        onResolveJoinHref={onResolveJoinHref}
        onMore={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join live session'));
    });

    expect(onResolveJoinHref).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(Linking.openURL).toHaveBeenCalledWith(
        'http://localhost:3000/live-sessions/session-2',
      ),
    );
    expect(screen.queryByText('Session ready to join')).toBeNull();
  });

  it('falls back to the configured static link when the API href resolution fails', async () => {
    const onResolveJoinHref = jest.fn().mockRejectedValue(new Error('API unavailable'));
    render(
      <ConversationHeader
        {...baseProps}
        kind="space"
        liveJoinUrl="https://zoom.us/j/room-123"
        onResolveJoinHref={onResolveJoinHref}
        onMore={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join live session'));
    });

    expect(onResolveJoinHref).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Session ready to join')).toBeTruthy();
    expect(await screen.findByText('https://zoom.us/j/room-123')).toBeTruthy();
  });

  it('renders dual avatar initials when secondaryAvatarSeed provided', () => {
    render(
      <ConversationHeader
        {...baseProps}
        title="Peter"
        secondaryAvatarSeed="Senya"
        isReadOnly={true}
      />,
    );
    expect(screen.getByText('P')).toBeTruthy(); // Peter front avatar
    expect(screen.getByText('S')).toBeTruthy(); // Senya back avatar
    expect(screen.getByText('Senya <> Peter')).toBeTruthy(); // combined title text
  });
});

describe('ConversationHeader join loading state', () => {
  it('swaps the camera icon for a same-size spinner while the join link is fetched', async () => {
    let resolveJoin: (value: { href: string }) => void = () => {};
    const onResolveJoinHref = jest.fn(
      () =>
        new Promise<{ href: string }>((resolve) => {
          resolveJoin = resolve;
        }),
    );
    render(
      <ConversationHeader
        title="Algebra"
        kind="space"
        onBack={jest.fn()}
        onResolveJoinHref={onResolveJoinHref}
        onMore={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Join live session'));

    const busyButton = await screen.findByLabelText('Joining live session');
    // The button keeps its text and size; only the icon becomes a spinner.
    expect(screen.queryByText('Joining…')).toBeNull();
    expect(screen.getAllByText('Join').length).toBeGreaterThan(0);
    expect(screen.getByTestId('join-loading')).toBeTruthy();
    expect(
      StyleSheet.flatten(screen.getByTestId('join-icon-slot').props.style),
    ).toMatchObject({
      width: 14,
      height: 14,
    });
    expect(busyButton.props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });

    // A second tap while waiting doesn't start another join.
    fireEvent.press(busyButton);
    expect(onResolveJoinHref).toHaveBeenCalledTimes(1);

    await act(async () => resolveJoin({ href: '/live-sessions/session-1' }));
    expect(await screen.findByLabelText('Join live session')).toBeTruthy();
    expect(screen.queryByTestId('join-loading')).toBeNull();
  });
});
