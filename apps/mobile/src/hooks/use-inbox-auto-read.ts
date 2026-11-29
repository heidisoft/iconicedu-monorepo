import { useCallback, useEffect, useRef } from 'react';
import { AppState, type ViewToken } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { ActivityFeedItemVM } from '@iconicedu/shared-types';

/** An item counts as seen once at least this much of it has been on screen... */
export const INBOX_AUTO_READ_VISIBLE_PERCENT = 60;
/** ...for at least this long (matches the web inbox). */
export const INBOX_AUTO_READ_MIN_VIEW_MS = 1000;
/** Seen items are sent together after this short pause. */
export const INBOX_AUTO_READ_FLUSH_MS = 300;

const VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: INBOX_AUTO_READ_VISIBLE_PERCENT,
  minimumViewTime: INBOX_AUTO_READ_MIN_VIEW_MS,
};

function unreadIds(tokens: ViewToken[]): string[] {
  return tokens
    .filter((token) => token.isViewable)
    .map((token) => token.item as ActivityFeedItemVM | undefined)
    .filter((item): item is ActivityFeedItemVM => !!item?.ids?.id && !item.state?.isRead)
    .map((item) => item.ids.id);
}

/**
 * Marks inbox items read once the person has actually seen them: on screen,
 * mostly visible, for a moment, while the inbox is the focused screen and the
 * app is in the foreground. Pass the returned props to the inbox list.
 */
export function useInboxAutoRead({
  enabled,
  markRead,
}: {
  enabled: boolean;
  markRead: (ids: string[]) => void;
}) {
  const isFocused = useIsFocused();
  const state = useRef({ enabled, isFocused, markRead });
  state.current = { enabled, isFocused, markRead };
  const requested = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const visible = useRef<ViewToken[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canRead = () =>
    state.current.enabled &&
    state.current.isFocused &&
    AppState.currentState === 'active';

  const enqueue = useCallback((ids: string[]) => {
    for (const id of ids) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      pending.current.add(id);
    }
    if (!pending.current.size || flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      const ids = [...pending.current];
      pending.current.clear();
      if (ids.length) state.current.markRead(ids);
    }, INBOX_AUTO_READ_FLUSH_MS);
  }, []);

  // Must keep the same identity for the list's whole lifetime.
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken[] }) => {
      visible.current = viewableItems;
      if (canRead()) enqueue(unreadIds(viewableItems));
    },
  ).current;

  // The list only reports changes, so items already on screen when the inbox
  // regains focus (or the app returns to the foreground) are read after the
  // same short look.
  useEffect(() => {
    if (!enabled || !isFocused) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (canRead()) enqueue(unreadIds(visible.current));
      }, INBOX_AUTO_READ_MIN_VIEW_MS);
    };
    schedule();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [enabled, isFocused, enqueue]);

  // Send anything already seen when the inbox unmounts.
  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
      const ids = [...pending.current];
      pending.current.clear();
      if (ids.length) state.current.markRead(ids);
    },
    [],
  );

  return { viewabilityConfig: VIEWABILITY_CONFIG, onViewableItemsChanged };
}
