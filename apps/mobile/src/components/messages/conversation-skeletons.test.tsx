import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import {
  ClassicConversationSkeleton,
  FeedConversationSkeleton,
  FeedThreadRepliesSkeleton,
} from './conversation-skeletons';
import { resolveMobileMessageUiTheme } from './themes/registry';

const colors = { border: '#e4e6dd', card: '#ffffff', pageBg: '#f5f6f1' };

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors }),
}));

jest.mock('./themes/feed-message-list', () => ({ FeedMessageList: () => null }));
jest.mock('./message-list', () => ({ MessageList: () => null }));

describe('ClassicConversationSkeleton', () => {
  it('lays out grouped chat bubbles from both sides with a date separator', () => {
    render(<ClassicConversationSkeleton />);

    expect(screen.getByLabelText('Loading messages')).toBeTruthy();
    expect(screen.getAllByTestId('classic-skeleton-separator')).toHaveLength(1);
    expect(screen.getAllByTestId('classic-skeleton-row-other').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('classic-skeleton-row-own').length).toBeGreaterThan(0);
  });

  it('leaves room for a floating header', () => {
    render(<ClassicConversationSkeleton contentInsetTop={64} />);
    const style = StyleSheet.flatten(
      screen.getByTestId('classic-conversation-skeleton').props.style,
    );
    expect(style.paddingTop).toBe(64);
  });
});

describe('FeedConversationSkeleton', () => {
  it('lays out post cards on the theme card colour, some with inline comments', () => {
    render(<FeedConversationSkeleton contentInsetTop={40} />);

    expect(screen.getByLabelText('Loading posts')).toBeTruthy();
    const posts = screen.getAllByTestId('feed-skeleton-post');
    expect(posts).toHaveLength(3);
    expect(StyleSheet.flatten(posts[0]!.props.style).backgroundColor).toBe(colors.card);
    expect(screen.getAllByTestId('feed-skeleton-comment')).toHaveLength(3);
    const style = StyleSheet.flatten(
      screen.getByTestId('feed-conversation-skeleton').props.style,
    );
    expect(style.paddingTop).toBe(54);
  });
});

describe('FeedThreadRepliesSkeleton', () => {
  it('shows one comment row per expected reply, capped', () => {
    const { rerender } = render(
      <FeedThreadRepliesSkeleton rows={2} colors={colors as never} />,
    );
    expect(screen.getAllByTestId('feed-skeleton-comment')).toHaveLength(2);

    rerender(<FeedThreadRepliesSkeleton rows={40} colors={colors as never} />);
    expect(screen.getAllByTestId('feed-skeleton-comment')).toHaveLength(3);
  });
});

describe('message theme skeletons', () => {
  it('picks the skeleton that matches the theme', () => {
    expect(resolveMobileMessageUiTheme('feed').Skeleton).toBe(FeedConversationSkeleton);
    expect(resolveMobileMessageUiTheme('classic').Skeleton).toBe(
      ClassicConversationSkeleton,
    );
    expect(resolveMobileMessageUiTheme(undefined).Skeleton).toBe(
      ClassicConversationSkeleton,
    );
  });
});
