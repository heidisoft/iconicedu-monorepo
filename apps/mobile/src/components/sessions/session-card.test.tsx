jest.mock('@/lib/messages/open-live-session', () => ({
  openLiveSession: jest.fn((href: string) =>
    require('react-native').Linking.openURL(
      require('@/lib/messages/live-session-join').resolveJoinHrefForMobile(href),
    ),
  ),
  getLiveSessionShareUrl: jest.fn(async (href: string) => href),
}));
import React from 'react';
import { Alert, Linking, Share, StyleSheet, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SessionCard, type ClassSession } from './session-card';

const mockPush = jest.fn();
const mockOpenURL = jest.fn();
const mockFetchSpaceChannelMetaByChannelId = jest.fn();
const mockJoinLiveSessionMutateAsync = jest.fn();

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2f7d4a',
      primaryForeground: '#ffffff',
      primarySubtle: '#e2f0e2',
      action: '#25493c',
      actionForeground: '#ffffff',
      teal: '#25493c',
      tealBg: '#e7efe9',
      card: '#ffffff',
      inkSubtle: '#eef0ea',
      inputBg: '#f1f5f9',
      border: '#e2e8f0',
      text: '#0f172a',
      textMuted: '#64748b',
      textFaint: '#94a3b8',
    },
    isDark: false,
  }),
}));

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/lib/api/queries', () => ({
  fetchSpaceChannelMetaByChannelId: (...args: unknown[]) =>
    mockFetchSpaceChannelMetaByChannelId(...args),
}));
jest.mock('@/hooks/use-join-live-session', () => ({
  useJoinLiveSession: () => ({
    mutateAsync: (...args: unknown[]) => mockJoinLiveSessionMutateAsync(...args),
  }),
}));
jest.mock('lucide-react-native', () => ({
  Video: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'video-icon'} />;
  },
  Clock3: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'clock-icon'} />;
  },
  Share2: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'share-icon'} />;
  },
  X: ({ testID }: { testID?: string }) => {
    const { View } = require('react-native');
    return <View testID={testID ?? 'close-icon'} />;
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
}));
jest.spyOn(Linking, 'openURL').mockImplementation(mockOpenURL);
jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);

const baseSession: ClassSession = {
  id: 'test-1',
  label: 'Mar · Week 2',
  time: '2:30 PM',
  dayName: 'Mon',
  dayNum: '10',
  isToday: false,
  isLive: false,
  isPast: false,
  status: 'scheduled',
  meetingLink: null,
  channelId: 'channel-1',
  variant: 'default',
  disabled: false,
  startAt: '2025-03-10T14:30:00.000Z',
  endAt: '2025-03-10T15:30:00.000Z',
};

describe('SessionCard', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2025-03-10T14:25:00.000Z'));
    mockPush.mockClear();
    mockOpenURL.mockClear();
    mockFetchSpaceChannelMetaByChannelId.mockReset();
    mockJoinLiveSessionMutateAsync.mockReset();
    mockJoinLiveSessionMutateAsync.mockRejectedValue(
      new Error('Live sessions are not enabled for this channel'),
    );
  });

  afterEach(() => {
    jest.mocked(Date.now).mockRestore();
  });

  it('renders without crashing', () => {
    render(<SessionCard session={baseSession} />);
  });

  it('shows day name and number', () => {
    render(<SessionCard session={baseSession} />);
    expect(screen.getByText('Mon')).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();
  });

  it('shows session label and time', () => {
    render(<SessionCard session={baseSession} />);
    expect(screen.getByText('Mar · Week 2')).toBeTruthy();
    expect(screen.getByText('2:30 PM')).toBeTruthy();
  });

  it('renders a plain card with no classroom accent bar', () => {
    render(<SessionCard session={{ ...baseSession, themeKey: 'blue' }} />);

    expect(screen.queryByTestId('session-accent-edge')).toBeNull();
    expect(
      StyleSheet.flatten(screen.getByTestId('session-card').props.style),
    ).toMatchObject({
      backgroundColor: '#ffffff',
      borderWidth: 0,
    });
    expect(
      StyleSheet.flatten(screen.getByTestId('session-date-block').props.style),
    ).toMatchObject({ backgroundColor: '#eef0ea', borderColor: 'transparent' });
  });

  it('uses semantic action colors for an enabled join button', () => {
    render(
      <SessionCard
        session={{ ...baseSession, meetingLink: 'https://meet.example.com/abc' }}
      />,
    );

    expect(
      StyleSheet.flatten(screen.getByLabelText('Join session').props.style),
    ).toMatchObject({
      backgroundColor: '#25493c',
      borderColor: '#25493c',
    });
  });

  it('keeps the default session tile title size', () => {
    render(<SessionCard session={baseSession} />);

    expect(
      StyleSheet.flatten(screen.getByText('Mar · Week 2').props.style),
    ).toMatchObject({
      fontSize: 14,
      fontWeight: '600',
    });
  });

  it('can match the message list session title style', () => {
    render(<SessionCard session={baseSession} titleVariant="message-list" />);

    expect(
      StyleSheet.flatten(screen.getByText('Mar · Week 2').props.style),
    ).toMatchObject({
      fontSize: 17,
      fontWeight: '700',
    });
  });

  it('renders grouped educator and student names with icons', () => {
    render(
      <SessionCard
        session={{
          ...baseSession,
          participants: [
            { name: 'Priya Patel', kind: 'educator' },
            { name: 'Ava Lee', kind: 'child', themeKey: 'blue' },
          ],
        }}
      />,
    );

    expect(screen.getByText('Priya Patel')).toBeTruthy();
    expect(screen.getByText('Ava Lee')).toBeTruthy();
    expect(screen.getByTestId('presentation-icon')).toBeTruthy();
    expect(screen.getByTestId('user-icon')).toBeTruthy();
  });

  it('shows the live status pill at the scheduled start', () => {
    jest.mocked(Date.now).mockReturnValue(Date.parse(baseSession.startAt));
    render(<SessionCard session={baseSession} />);
    expect(screen.getByText('Live now')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByLabelText('Join live session')).toBeTruthy();
  });

  it('shows Join button for upcoming sessions', () => {
    render(
      <SessionCard
        session={{ ...baseSession, meetingLink: 'https://meet.example.com/abc' }}
      />,
    );
    expect(screen.getByText('Join')).toBeTruthy();
  });

  it('before the window, keeps the countdown but shows the join link on tap without joining', () => {
    jest.mocked(Date.now).mockReturnValue(Date.parse('2025-03-10T12:30:00.000Z'));
    render(
      <SessionCard session={{ ...baseSession, meetingLink: 'https://zoom.us/j/abc' }} />,
    );
    const button = screen.getByLabelText('Starts in 2h, show join link');
    expect(button).not.toBeDisabled();
    expect(screen.getByText('Starts in 2h')).toBeTruthy();

    fireEvent.press(button);

    expect(screen.getByText('Class starts in 2h')).toBeTruthy();
    expect(screen.getByText('https://zoom.us/j/abc')).toBeTruthy();
    expect(mockJoinLiveSessionMutateAsync).not.toHaveBeenCalled();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('before the window, uses the classroom link and says when no link exists yet', async () => {
    jest.mocked(Date.now).mockReturnValue(Date.parse('2025-03-10T12:30:00.000Z'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValueOnce({ liveSession: null });
    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Starts in 2h, show join link'));
    });

    expect(mockJoinLiveSessionMutateAsync).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      'Join link not ready yet',
      'It will be here 10 minutes before class starts.',
    );
    alert.mockRestore();
  });

  it('does not show join button when join action is disabled by parent', () => {
    render(<SessionCard session={baseSession} showJoinButton={false} />);
    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.queryByText('Join Now')).toBeNull();
  });

  it('shows the external join dialog from the join button', () => {
    render(
      <SessionCard session={{ ...baseSession, meetingLink: 'https://zoom.us/j/abc' }} />,
    );

    fireEvent.press(screen.getByLabelText('Join session'));

    expect(screen.getByText('Session ready to join')).toBeTruthy();
    expect(screen.getByText('https://zoom.us/j/abc')).toBeTruthy();
    expect(screen.getByText('Share')).toBeTruthy();
    expect(screen.getByText('Join Zoom')).toBeTruthy();
    expect(screen.getByLabelText('Share join link')).toBeTruthy();
    expect(screen.getByLabelText('Open Zoom')).toBeTruthy();
    expect(screen.getByLabelText('Close join dialog')).toBeTruthy();
    expect(mockOpenURL).not.toHaveBeenCalled();
  });

  it('opens the iPad meeting only after the ready dialog has dismissed', () => {
    const originalOS = Platform.OS;
    Platform.OS = 'ios';
    try {
      render(
        <SessionCard
          session={{
            ...baseSession,
            meetingLink: 'https://app.invalid/live/aaaa-bbbb-cccc',
          }}
        />,
      );
      fireEvent.press(screen.getByLabelText('Join session'));
      expect(screen.getByTestId('native-sheet')).toBeTruthy();
      expect(mockOpenURL).not.toHaveBeenCalled();
      // Tapping Open closes the native sheet; the meeting opens from the
      // sheet's onDidDismiss, exactly once.
      fireEvent.press(screen.getByLabelText('Open session'));
      expect(screen.queryByTestId('native-sheet')).toBeNull();
      expect(mockOpenURL).toHaveBeenCalledWith('https://app.invalid/live/aaaa-bbbb-cccc');
      expect(mockOpenURL).toHaveBeenCalledTimes(1);
    } finally {
      Platform.OS = originalOS;
    }
  });

  it('keeps the Join button as is and spins its icon while the link is fetched', async () => {
    let resolveMeta: (value: unknown) => void = () => {};
    mockFetchSpaceChannelMetaByChannelId.mockReturnValue(
      new Promise((resolve) => {
        resolveMeta = resolve;
      }),
    );
    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    const busy = screen.getByLabelText('Joining live session');
    expect(busy.props.accessibilityState).toMatchObject({ busy: true });
    expect(screen.getByTestId('join-loading')).toBeTruthy();
    // Same text and colour as before — it doesn't turn grey or change wording.
    expect(screen.getByText('Join')).toBeTruthy();
    expect(screen.queryByText('Joining…')).toBeNull();
    expect(StyleSheet.flatten(busy.props.style)).toMatchObject({ opacity: 1 });

    await act(async () => resolveMeta(null));
    await waitFor(() => expect(screen.queryByTestId('join-loading')).toBeNull());
  });

  it('opens internal meeting links directly from the join button', () => {
    render(
      <SessionCard session={{ ...baseSession, meetingLink: '/live-sessions/abc' }} />,
    );

    fireEvent.press(screen.getByLabelText('Join session'));

    expect(mockOpenURL).toHaveBeenCalledWith('http://localhost:3000/live-sessions/abc');
  });

  it('shows the external join dialog from channel live session config', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: {
        enabled: true,
        provider: 'zoom',
        mode: 'video',
        joinUrl: 'https://zoom.us/j/from-channel',
      },
    });

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    await waitFor(() =>
      expect(mockFetchSpaceChannelMetaByChannelId).toHaveBeenCalledWith('channel-1'),
    );
    expect(await screen.findByText('Session ready to join')).toBeTruthy();
    expect(await screen.findByText('https://zoom.us/j/from-channel')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('opens internal channel join urls directly from the join button', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: {
        enabled: true,
        provider: 'daily',
        mode: 'video',
        joinUrl: '/acme/live-sessions/abc',
      },
    });

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    await waitFor(() =>
      expect(mockFetchSpaceChannelMetaByChannelId).toHaveBeenCalledWith('channel-1'),
    );
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith(
        'http://localhost:3000/acme/live-sessions/abc',
      ),
    );
  });

  it('falls back to the classroom sessions tab when no meeting link is present', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: null,
    });

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    expect(screen.getByText('Mar · Week 2')).toBeTruthy();
    await waitFor(() =>
      expect(mockFetchSpaceChannelMetaByChannelId).toHaveBeenCalledWith('channel-1'),
    );
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith({
        pathname: '/(app)/spaces/[channelId]',
        params: { channelId: 'channel-1', tab: 'sessions' },
      }),
    );
  });

  it('creates and joins a live session via the API when no link is configured', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: null,
    });
    mockJoinLiveSessionMutateAsync.mockResolvedValue({
      sessionId: 'session-1',
      joinPath: '/acme/live-sessions/session-1',
      status: 'live',
      created: true,
      provider: 'daily',
    });

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    await waitFor(() =>
      expect(mockJoinLiveSessionMutateAsync).toHaveBeenCalledWith('channel-1'),
    );
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith(
        'http://localhost:3000/acme/live-sessions/session-1',
      ),
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('prefers the API join over a configured channel-level link, matching web', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: {
        enabled: true,
        provider: 'custom',
        mode: 'video',
        joinUrl: 'https://zoom.us/j/from-channel',
      },
    });
    mockJoinLiveSessionMutateAsync.mockResolvedValue({
      sessionId: 'session-1',
      joinPath: '/acme/live-sessions/session-1',
      status: 'live',
      created: true,
      provider: 'daily',
    });

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    await waitFor(() =>
      expect(mockJoinLiveSessionMutateAsync).toHaveBeenCalledWith('channel-1'),
    );
    await waitFor(() =>
      expect(mockOpenURL).toHaveBeenCalledWith(
        'http://localhost:3000/acme/live-sessions/session-1',
      ),
    );
    expect(mockFetchSpaceChannelMetaByChannelId).not.toHaveBeenCalled();
    expect(screen.queryByText('https://zoom.us/j/from-channel')).toBeNull();
  });

  it('falls back to the configured channel-level link when the API join fails', async () => {
    mockFetchSpaceChannelMetaByChannelId.mockResolvedValue({
      liveSession: {
        enabled: true,
        provider: 'custom',
        mode: 'video',
        joinUrl: 'https://zoom.us/j/from-channel',
      },
    });
    mockJoinLiveSessionMutateAsync.mockRejectedValue(new Error('API unavailable'));

    render(<SessionCard session={baseSession} />);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Join session'));
    });

    await waitFor(() =>
      expect(mockJoinLiveSessionMutateAsync).toHaveBeenCalledWith('channel-1'),
    );
    expect(await screen.findByText('Session ready to join')).toBeTruthy();
    expect(await screen.findByText('https://zoom.us/j/from-channel')).toBeTruthy();
  });

  it('shows Recording for past sessions', () => {
    render(<SessionCard session={{ ...baseSession, isPast: true }} />);
    expect(screen.getByText('Recording')).toBeTruthy();
  });

  it('keeps a past tile opaque with a hairline border for contrast over tinted sections', () => {
    render(<SessionCard session={{ ...baseSession, isPast: true }} />);

    const cardStyle = StyleSheet.flatten(screen.getByTestId('session-card').props.style);
    expect(cardStyle).toMatchObject({
      backgroundColor: '#ffffff',
      borderColor: '#e2e8f0',
    });
    expect(cardStyle.borderWidth).toBeGreaterThan(0);
    // No translucent fill — muted text + dropped shadow carry the de-emphasis.
    expect(cardStyle.opacity ?? 1).toBe(1);
    expect(cardStyle.shadowOpacity).toBe(0);
    // The date chip stays on the pale fill so it still reads against the card.
    expect(
      StyleSheet.flatten(screen.getByTestId('session-date-block').props.style),
    ).toMatchObject({ backgroundColor: '#eef0ea' });
  });

  it('applies the same opaque treatment to a disabled (cancelled) tile', () => {
    render(
      <SessionCard session={{ ...baseSession, disabled: true, variant: 'exception' }} />,
    );

    const cardStyle = StyleSheet.flatten(screen.getByTestId('session-card').props.style);
    expect(cardStyle).toMatchObject({
      backgroundColor: '#ffffff',
      borderColor: '#e2e8f0',
    });
    expect(cardStyle.borderWidth).toBeGreaterThan(0);
    expect(cardStyle.opacity ?? 1).toBe(1);
  });

  it('shows a Completed pill for a past session that counts as complete', () => {
    render(<SessionCard session={{ ...baseSession, isPast: true, isCompleted: true }} />);
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.queryByText('Pending')).toBeNull();
    expect(screen.queryByText('Disputed')).toBeNull();
  });

  it('shows a Disputed pill for a past session a party disputed', () => {
    render(
      <SessionCard
        session={{
          ...baseSession,
          isPast: true,
          isCompleted: false,
          isDisputed: true,
        }}
      />,
    );
    expect(screen.getByText('Disputed')).toBeTruthy();
    expect(screen.queryByText('Completed')).toBeNull();
  });

  it('shows a Pending pill for a past session that is neither complete nor disputed', () => {
    render(
      <SessionCard session={{ ...baseSession, isPast: true, isCompleted: false }} />,
    );
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.queryByText('Completed')).toBeNull();
  });

  it('does not show a completion pill for a cancelled past session', () => {
    render(
      <SessionCard session={{ ...baseSession, isPast: true, status: 'cancelled' }} />,
    );
    expect(screen.queryByText('Pending')).toBeNull();
    expect(screen.queryByText('Completed')).toBeNull();
  });

  it('renders a cancel button when a cancel action is provided', () => {
    render(
      <SessionCard
        session={baseSession}
        cancelAction={{ onPress: jest.fn(), accessibilityLabel: 'Cancel class session' }}
      />,
    );

    expect(screen.getByText('Cancel')).toBeTruthy();
    expect(screen.getByLabelText('Cancel class session')).toBeTruthy();
  });

  it('fires the provided cancel callback', () => {
    const onCancel = jest.fn();
    render(<SessionCard session={baseSession} cancelAction={{ onPress: onCancel }} />);
    fireEvent.press(screen.getByLabelText('Cancel session'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows Canceled badge for exception variant', () => {
    render(<SessionCard session={{ ...baseSession, variant: 'exception' }} />);
    expect(screen.getByText('Canceled')).toBeTruthy();
  });

  it('shows Rescheduled badge for override variant', () => {
    render(<SessionCard session={{ ...baseSession, variant: 'override' }} />);
    expect(screen.getByText('Rescheduled')).toBeTruthy();
  });

  it('opens classroom messages from the card when configured', () => {
    render(<SessionCard session={baseSession} pressTarget="messages" />);

    fireEvent.press(screen.getByLabelText('Open session details'));

    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/(app)/spaces/[channelId]',
      params: { channelId: 'channel-1', tab: 'messages' },
    });
  });

  it('does not navigate from the card when card press is disabled', () => {
    render(<SessionCard session={baseSession} enableCardPress={false} />);

    fireEvent.press(screen.getByLabelText('Open session details'));

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('shows student names next to the time', () => {
    render(
      <SessionCard
        session={{
          ...baseSession,
          students: [
            { name: 'Alice', themeKey: 'blue' },
            { name: 'Bob', themeKey: 'teal' },
          ],
        }}
      />,
    );
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();
  });

  it('shows participant names next to the time', () => {
    render(
      <SessionCard
        session={{
          ...baseSession,
          participants: [
            { name: 'Alice', kind: 'child', themeKey: 'blue' },
            { name: 'Mr. Chen', kind: 'educator', themeKey: 'teal' },
          ],
        }}
      />,
    );
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Mr. Chen')).toBeTruthy();
  });

  it('does not render student separator when no students', () => {
    render(<SessionCard session={{ ...baseSession, students: [] }} />);
    expect(screen.queryByText('·')).toBeNull();
  });
});
