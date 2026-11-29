import { act, renderHook } from '@testing-library/react-native';
import { AppState, type ViewToken } from 'react-native';
import type { ActivityFeedItemVM } from '@iconicedu/shared-types';
import {
  INBOX_AUTO_READ_FLUSH_MS,
  INBOX_AUTO_READ_MIN_VIEW_MS,
  useInboxAutoRead,
} from './use-inbox-auto-read';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));

function token(id: string, isRead = false, isViewable = true): ViewToken {
  return {
    item: { ids: { id }, state: { isRead } } as unknown as ActivityFeedItemVM,
    key: id,
    index: 0,
    isViewable,
  } as ViewToken;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockFocused = true;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
});

afterEach(() => jest.useRealTimers());

function setup(enabled = true) {
  const markRead = jest.fn();
  const hook = renderHook(
    (props: { enabled: boolean }) =>
      useInboxAutoRead({ enabled: props.enabled, markRead }),
    { initialProps: { enabled } },
  );
  return { markRead, ...hook };
}

it('asks the list to report items mostly on screen for a second', () => {
  const { result } = setup();
  expect(result.current.viewabilityConfig).toEqual({
    itemVisiblePercentThreshold: 60,
    minimumViewTime: INBOX_AUTO_READ_MIN_VIEW_MS,
  });
});

it('marks seen unread items read together, once each', () => {
  const { result, markRead } = setup();

  act(() => {
    result.current.onViewableItemsChanged({
      viewableItems: [token('a'), token('b', true), token('c'), token('d', false, false)],
    });
    result.current.onViewableItemsChanged({ viewableItems: [token('a'), token('c')] });
    jest.advanceTimersByTime(INBOX_AUTO_READ_FLUSH_MS);
  });

  expect(markRead).toHaveBeenCalledTimes(1);
  expect(markRead).toHaveBeenCalledWith(['a', 'c']);
});

it('does nothing when the flag is off', () => {
  const { result, markRead } = setup(false);
  act(() => {
    result.current.onViewableItemsChanged({ viewableItems: [token('a')] });
    jest.advanceTimersByTime(INBOX_AUTO_READ_MIN_VIEW_MS + INBOX_AUTO_READ_FLUSH_MS);
  });
  expect(markRead).not.toHaveBeenCalled();
});

it('does not read items while another tab is in front or the app is in the background', () => {
  mockFocused = false;
  const { result, markRead, rerender } = setup();
  act(() => {
    result.current.onViewableItemsChanged({ viewableItems: [token('a')] });
    jest.advanceTimersByTime(INBOX_AUTO_READ_FLUSH_MS);
  });
  expect(markRead).not.toHaveBeenCalled();

  mockFocused = true;
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'background',
  });
  rerender({ enabled: true });
  act(() => {
    result.current.onViewableItemsChanged({ viewableItems: [token('b')] });
    jest.advanceTimersByTime(INBOX_AUTO_READ_MIN_VIEW_MS + INBOX_AUTO_READ_FLUSH_MS);
  });
  expect(markRead).not.toHaveBeenCalled();
});

it('reads items already on screen when the inbox comes back into focus', () => {
  mockFocused = false;
  const { result, markRead, rerender } = setup();
  act(() => {
    result.current.onViewableItemsChanged({ viewableItems: [token('a')] });
  });

  mockFocused = true;
  rerender({ enabled: true });
  act(() => {
    jest.advanceTimersByTime(INBOX_AUTO_READ_MIN_VIEW_MS + INBOX_AUTO_READ_FLUSH_MS);
  });

  expect(markRead).toHaveBeenCalledWith(['a']);
});

it('sends items already seen when the inbox closes', () => {
  const { result, markRead, unmount } = setup();
  act(() => {
    result.current.onViewableItemsChanged({ viewableItems: [token('a')] });
  });
  unmount();
  expect(markRead).toHaveBeenCalledWith(['a']);
});
