import { act, renderHook } from '@testing-library/react-native';
import { useSessionJoinState } from './use-session-join-state';

it('updates at the join window, scheduled start, and scheduled end without a reload', () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date('2026-12-04T14:19:59Z'));
    const { result, unmount } = renderHook(() =>
      useSessionJoinState('2026-12-04T14:30:00Z', '2026-12-04T15:00:00Z'),
    );
    expect(result.current).toEqual({
      label: 'Starts in 11m',
      disabled: true,
      live: false,
    });
    act(() => jest.advanceTimersByTime(1000));
    expect(result.current).toEqual({ label: 'Join', disabled: false, live: false });
    for (let minute = 0; minute < 10; minute++) {
      act(() => jest.advanceTimersByTime(60_000));
    }
    expect(result.current).toEqual({ label: 'Join now', disabled: false, live: true });
    for (let minute = 0; minute < 30; minute++) {
      act(() => jest.advanceTimersByTime(60_000));
    }
    expect(result.current).toEqual({ label: 'Class ended', disabled: true, live: false });
    unmount();
  } finally {
    jest.useRealTimers();
  }
});
