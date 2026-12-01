import { useCallback, useEffect, useRef, useState } from 'react';

/** How long to wait for a pull-to-refresh to start fetching before hiding the spinner. */
const START_GRACE_MS = 1500;

/**
 * Shows the pull-to-refresh spinner only for refreshes the person started.
 *
 * Message screens refetch in the background on every realtime event (a
 * reaction, a new message, a thread reply). Passing that `isRefetching` flag
 * straight to `refreshing` makes the RefreshControl appear and the list jump
 * on every event. This hook ties the spinner to the pull gesture instead: it
 * turns on when `onRefresh` runs and off when that refresh finishes (the
 * returned promise settles, or `isRefetching` goes true → false).
 */
export function usePullToRefreshIndicator(
  isRefetching: boolean,
  onRefresh?: () => void | Promise<unknown>,
): { refreshing: boolean; onRefresh?: () => void } {
  const [pulling, setPulling] = useState(false);
  const sawFetchRef = useRef(false);

  useEffect(() => {
    if (!pulling) return;
    if (isRefetching) {
      sawFetchRef.current = true;
      return;
    }
    if (sawFetchRef.current) {
      sawFetchRef.current = false;
      setPulling(false);
    }
  }, [isRefetching, pulling]);

  // If the refresh never starts fetching (e.g. served from cache), don't spin forever.
  useEffect(() => {
    if (!pulling) return;
    const timer = setTimeout(() => {
      if (!sawFetchRef.current) setPulling(false);
    }, START_GRACE_MS);
    return () => clearTimeout(timer);
  }, [pulling]);

  const handleRefresh = useCallback(() => {
    if (!onRefresh) return;
    sawFetchRef.current = false;
    setPulling(true);
    const result = onRefresh();
    if (result && typeof (result as Promise<unknown>).finally === 'function') {
      void (result as Promise<unknown>)
        .catch(() => undefined)
        .finally(() => {
          sawFetchRef.current = false;
          setPulling(false);
        });
    }
  }, [onRefresh]);

  return { refreshing: pulling, onRefresh: onRefresh ? handleRefresh : undefined };
}
