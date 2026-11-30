import { useCallback, useRef, useState } from 'react';
import type {
  FlatList,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';

/** Releases faster than this keep scrolling, so they snap on momentum end. */
const FLING_VELOCITY = 0.2;

/**
 * Where the list should settle when a scroll ends inside the search header:
 * fully shown (0) or tucked away (the header's height). Outside the header,
 * or while pulling to refresh (negative offset), leave the list where it is.
 */
export function resolveSearchSnapOffset(offsetY: number, headerHeight: number) {
  if (headerHeight <= 0 || offsetY <= 0 || offsetY >= headerHeight) return null;
  return offsetY < headerHeight / 2 ? 0 : headerHeight;
}

/**
 * Chat-app style search that sits at the top of a list, scrolled out of view
 * until the person pulls the list down. Pulling further still triggers the
 * list's pull-to-refresh. Pass `keepVisible` while there is search text or the
 * field is focused so the list never tucks the search away mid-search.
 */
export function usePullToRevealSearch<T>({
  keepVisible,
  restingGap = 0,
}: {
  keepVisible: boolean;
  /** Bottom padding of the header that stays on screen as the gap above the first row. */
  restingGap?: number;
}) {
  const listRef = useRef<FlatList<T>>(null);
  const headerHeight = useRef(0);
  const [listHeight, setListHeight] = useState(0);
  const [searchHeight, setSearchHeight] = useState(0);
  const keepVisibleRef = useRef(keepVisible);
  keepVisibleRef.current = keepVisible;

  const hide = useCallback((animated = true) => {
    if (keepVisibleRef.current || headerHeight.current <= 0) return;
    listRef.current?.scrollToOffset({ offset: headerHeight.current, animated });
  }, []);

  const reveal = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, []);

  // The header lays out each time the list mounts: start with it tucked away.
  const onHeaderLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = Math.max(
        0,
        Math.round(event.nativeEvent.layout.height) - restingGap,
      );
      headerHeight.current = height;
      setSearchHeight(height);
      // Wait a frame so the content is tall enough to scroll that far.
      requestAnimationFrame(() => hide(false));
    },
    [hide, restingGap],
  );

  const onListLayout = useCallback((event: LayoutChangeEvent) => {
    setListHeight(Math.round(event.nativeEvent.layout.height));
  }, []);

  const snap = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const target = resolveSearchSnapOffset(
      event.nativeEvent.contentOffset.y,
      headerHeight.current,
    );
    if (target === null) return;
    if (target > 0 && keepVisibleRef.current) return;
    listRef.current?.scrollToOffset({ offset: target, animated: true });
  }, []);

  // A fling carries on after the finger lifts; settle when its momentum ends.
  const onScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (Math.abs(event.nativeEvent.velocity?.y ?? 0) > FLING_VELOCITY) return;
      snap(event);
    },
    [snap],
  );

  // A short list still needs room to scroll the search out of view.
  const contentMinHeight = listHeight > 0 ? listHeight + searchHeight : undefined;

  return {
    listRef,
    hide,
    reveal,
    onHeaderLayout,
    onListLayout,
    contentMinHeight,
    onScrollEndDrag,
    onMomentumScrollEnd: snap,
  };
}
