jest.mock('@/lib/messages/open-live-session', () => ({
  openLiveSession: jest.fn(),
  getLiveSessionShareUrl: jest.fn(async (href: string) => href),
}));

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text, StyleSheet } from 'react-native';
import {
  ClassroomHeroHeader,
  summarizeClassroomRoles,
  visibleClassroomParticipants,
} from './classroom-hero-header';
import { classroomHeaderTint } from '@/lib/classroom-theme-colors';
import { openLiveSession } from '@/lib/messages/open-live-session';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      teal: '#25493c',
      tealFg: '#ffffff',
      action: '#25493c',
      actionForeground: '#ffffff',
      pageBg: '#f5f6f1',
      text: '#1f2a26',
      textMuted: '#6b7469',
      border: '#e4e6dd',
      inputBg: '#ffffff',
      card: '#ffffff',
      modalOverlay: 'rgba(0,0,0,0.4)',
    },
  }),
}));

jest.mock('lucide-react-native', () => {
  const { View } = require('react-native');
  const icon = (name: string) => {
    const Icon = () => <View testID={`${name}-icon`} />;
    Icon.displayName = `${name}-icon`;
    return Icon;
  };
  return {
    ChevronLeft: icon('back'),
    ChevronDown: icon('chevron-down'),
    MoreVertical: icon('more'),
    Video: icon('video'),
    Share2: icon('share'),
    X: icon('close'),
  };
});

jest.mock('@/lib/learning-space-icons', () => ({
  getChannelTopicIcon: () => () => null,
  ChannelTopicIconBadge: () => {
    const { View } = require('react-native');
    return <View testID="learning-space-icon-badge" />;
  },
}));

const participants = [
  { name: 'Ms Rivera', kind: 'educator' as const },
  { name: 'Ava Chen', kind: 'child' as const, themeKey: 'pink' },
  { name: 'Leo Chen', kind: 'child' as const, themeKey: 'sky' },
  { name: 'Mei Chen', kind: 'guardian' as const },
  { name: 'Classroom Bot', kind: 'system' as const },
];

describe('ClassroomHeroHeader', () => {
  const baseProps = {
    title: 'Algebra Club',
    subtitle: 'Mathematics',
    participantProfiles: participants,
    themeKey: 'teal',
    onBack: jest.fn(),
    onMore: jest.fn(),
  };

  beforeEach(() => jest.clearAllMocks());

  it('expands the rightmost avatar by default and one avatar at a time', () => {
    render(
      <ClassroomHeroHeader
        {...baseProps}
        currentProfileName="Mei Chen"
        currentProfileKind="guardian"
      />,
    );

    expect(screen.getByText('Mathematics')).toBeTruthy();
    expect(screen.getAllByText('Algebra Club').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('3 people in this classroom')).toBeTruthy();
    expect(screen.getByText('MR')).toBeTruthy();
    // The rightmost avatar (Leo) shows its name beside it.
    expect(screen.getByLabelText('Hide Leo Chen')).toBeTruthy();
    expect(screen.getByTestId('classroom-hero-participant-name')).toHaveTextContent(
      'Leo Chen',
    );

    fireEvent.press(screen.getByLabelText('Show Ava Chen'));

    expect(screen.getAllByTestId('classroom-hero-participant-name')).toHaveLength(1);
    expect(screen.getByTestId('classroom-hero-participant-name')).toHaveTextContent(
      'Ava Chen',
    );
    expect(screen.getByLabelText('Show Leo Chen')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Hide Ava Chen'));

    expect(screen.queryByTestId('classroom-hero-participant-name')).toBeNull();
  });

  it('expands the rightmost avatar whoever is viewing', () => {
    render(
      <ClassroomHeroHeader
        {...baseProps}
        currentProfileName="Ms Rivera"
        currentProfileKind="educator"
      />,
    );

    expect(screen.getByTestId('classroom-hero-participant-name')).toHaveTextContent(
      'Mei Chen',
    );
  });

  it('shows the next class beside the avatars and opens sessions on press', () => {
    const onNextClassPress = jest.fn();
    render(
      <ClassroomHeroHeader
        {...baseProps}
        nextClass={{ label: 'Thu 4:00 PM', isLive: false }}
        onNextClassPress={onNextClassPress}
      />,
    );

    expect(screen.getByText('Next · Thu 4:00 PM')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Next class Thu 4:00 PM'));
    expect(onNextClassPress).toHaveBeenCalledTimes(1);
  });

  it('says the class is live now while it is running', () => {
    render(
      <ClassroomHeroHeader
        {...baseProps}
        nextClass={{ label: 'Today 9:00 AM', isLive: true }}
      />,
    );
    expect(screen.getByText('Live now')).toBeTruthy();
  });

  it('hides the next-class chip when nothing is upcoming', () => {
    render(<ClassroomHeroHeader {...baseProps} nextClass={null} />);
    expect(screen.queryByTestId('classroom-hero-next-class')).toBeNull();
  });

  it('falls back to "Classroom" when there is no subject', () => {
    render(<ClassroomHeroHeader {...baseProps} subtitle={null} />);
    expect(screen.getByText('Classroom')).toBeTruthy();
  });

  it('shows friendly help copy instead of the internal Support description', () => {
    render(
      <ClassroomHeroHeader
        {...baseProps}
        title="Live Support"
        subtitle="ICONIC support channel for questions and threaded replies."
        isSupportChannel
      />,
    );

    expect(
      screen.getByText(
        'Ask us about payments, scheduling, or anything else. We’re here to help.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText('ICONIC support channel for questions and threaded replies.'),
    ).toBeNull();
  });

  it('opens classroom details and goes back from the hero controls', () => {
    render(<ClassroomHeroHeader {...baseProps} />);

    fireEvent.press(screen.getByLabelText('Open Algebra Club details'));
    fireEvent.press(screen.getByLabelText('Classroom options'));
    fireEvent.press(screen.getByLabelText('Go back'));

    expect(baseProps.onMore).toHaveBeenCalledTimes(2);
    expect(baseProps.onBack).toHaveBeenCalledTimes(1);
  });

  it('hides the options button for read-only viewers', () => {
    render(<ClassroomHeroHeader {...baseProps} isReadOnly />);
    expect(screen.queryByLabelText('Classroom options')).toBeNull();
  });

  it('shares the join flow with the conversation header', () => {
    const onJoinPress = jest.fn();
    render(
      <ClassroomHeroHeader
        {...baseProps}
        liveJoinUrl="/live-sessions/session-1"
        onJoinPress={onJoinPress}
      />,
    );

    fireEvent.press(screen.getByLabelText('Join live session'));

    expect(onJoinPress).toHaveBeenCalledTimes(1);
    expect(openLiveSession).toHaveBeenCalledWith('/live-sessions/session-1');
  });

  it('confirms external providers in the join dialog', () => {
    render(<ClassroomHeroHeader {...baseProps} liveJoinUrl="https://zoom.us/j/123" />);

    fireEvent.press(screen.getByLabelText('Join live session'));

    expect(screen.getByText('Session ready to join')).toBeTruthy();
    expect(openLiveSession).not.toHaveBeenCalled();
  });

  it('renders children (the tab bar) and reports its expanded height', () => {
    const onExpandedHeightChange = jest.fn();
    render(
      <ClassroomHeroHeader {...baseProps} onExpandedHeightChange={onExpandedHeightChange}>
        <Text>Tabs</Text>
      </ClassroomHeroHeader>,
    );
    expect(screen.getByText('Tabs')).toBeTruthy();

    const sheet = screen.getByText('Tabs').parent!.parent!;
    fireEvent(sheet, 'layout', { nativeEvent: { layout: { height: 240 } } });
    expect(onExpandedHeightChange).toHaveBeenCalledWith(240);
  });

  it('uses the app action colour for Join on the soft header', () => {
    render(<ClassroomHeroHeader {...baseProps} liveJoinUrl="/live" />);
    expect(screen.getByLabelText('Join live session')).toHaveStyle({
      backgroundColor: '#25493c',
    });
  });

  it('opens again from a tap on the collapsed title, with a visible chevron', () => {
    const controller = {
      progress: { value: 0 },
      range: { value: 0 },
      locked: { value: false },
      reduceMotion: false,
      expand: jest.fn(),
      animateTo: jest.fn(),
      setScrollToTop: jest.fn(),
      requestExpand: jest.fn(),
    };
    render(<ClassroomHeroHeader {...baseProps} collapsed controller={controller} />);
    const compact = screen.getByTestId('classroom-hero-compact-title');
    expect(screen.getByTestId('chevron-down-icon')).toBeTruthy();
    const moreCalls = baseProps.onMore.mock.calls.length;
    fireEvent.press(compact);
    expect(controller.requestExpand).toHaveBeenCalled();
    // The details stay one tap away in the info sheet, not in the header.
    expect(baseProps.onMore).toHaveBeenCalledTimes(moreCalls);
  });

  it('hides the expanded body from assistive tech when collapsed', () => {
    render(<ClassroomHeroHeader {...baseProps} collapsed />);
    expect(screen.queryByLabelText('Open Algebra Club details')).toBeNull();
  });
});

describe('classroom hero helpers', () => {
  it('drops system actors and the current viewer', () => {
    expect(
      visibleClassroomParticipants({
        participantProfiles: participants,
        currentProfileName: ' ms  rivera ',
        currentProfileKind: 'educator',
      }).map((p) => p.name),
    ).toEqual(['Ava Chen', 'Leo Chen', 'Mei Chen']);
  });

  it('pluralises role counts in a stable order', () => {
    expect(
      summarizeClassroomRoles([
        { kind: 'guardian' },
        { kind: 'child' },
        { kind: 'educator' },
        { kind: 'educator' },
      ]),
    ).toBe('2 educators · 1 student · 1 guardian');
  });

  it('derives a soft solid tint from the class colour, with a safe default', () => {
    const light = classroomHeaderTint('teal', { isDark: false, pageBg: '#f5f6f1' });
    expect(light.accent).toBe('#3f978f');
    expect(light.surface).toBe('#e0eeed');
    const dark = classroomHeaderTint('teal', { isDark: true, pageBg: '#1c1c1e' });
    expect(dark.surface).not.toBe(light.surface);
    expect(classroomHeaderTint('nope', { isDark: false, pageBg: '#fff' })).toEqual(
      classroomHeaderTint('emerald', { isDark: false, pageBg: '#fff' }),
    );
  });
});

describe('ClassroomHeroHeader join loading state', () => {
  it('swaps the camera icon for a same-size spinner while the join link is fetched', async () => {
    let resolveJoin: (value: { href: string }) => void = () => {};
    const onResolveJoinHref = jest.fn(
      () =>
        new Promise<{ href: string }>((resolve) => {
          resolveJoin = resolve;
        }),
    );
    render(
      <ClassroomHeroHeader
        title="Algebra"
        themeKey="teal"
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
      width: 15,
      height: 15,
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
