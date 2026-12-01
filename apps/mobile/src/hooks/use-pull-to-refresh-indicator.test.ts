import { act, renderHook } from '@testing-library/react-native';
import { usePullToRefreshIndicator } from './use-pull-to-refresh-indicator';

describe('usePullToRefreshIndicator', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('ignores background refetches the person did not start', () => {
    const { result, rerender } = renderHook(
      ({ fetching }: { fetching: boolean }) =>
        usePullToRefreshIndicator(fetching, jest.fn()),
      { initialProps: { fetching: false } },
    );
    rerender({ fetching: true });
    expect(result.current.refreshing).toBe(false);
  });

  it('spins from the pull until that refetch finishes', () => {
    const { result, rerender } = renderHook(
      ({ fetching }: { fetching: boolean }) =>
        usePullToRefreshIndicator(fetching, jest.fn()),
      { initialProps: { fetching: false } },
    );
    act(() => result.current.onRefresh?.());
    expect(result.current.refreshing).toBe(true);
    rerender({ fetching: true });
    expect(result.current.refreshing).toBe(true);
    rerender({ fetching: false });
    expect(result.current.refreshing).toBe(false);
  });

  it('stops when the returned promise settles', async () => {
    let resolve!: () => void;
    const onRefresh = () => new Promise<void>((r) => (resolve = r));
    const { result } = renderHook(() => usePullToRefreshIndicator(false, onRefresh));
    act(() => result.current.onRefresh?.());
    expect(result.current.refreshing).toBe(true);
    await act(async () => resolve());
    expect(result.current.refreshing).toBe(false);
  });

  it('gives up if the refresh never starts fetching', () => {
    const { result } = renderHook(() => usePullToRefreshIndicator(false, jest.fn()));
    act(() => result.current.onRefresh?.());
    act(() => jest.advanceTimersByTime(1600));
    expect(result.current.refreshing).toBe(false);
  });

  it('has no handler when there is nothing to refresh', () => {
    const { result } = renderHook(() => usePullToRefreshIndicator(false));
    expect(result.current.onRefresh).toBeUndefined();
  });
});
