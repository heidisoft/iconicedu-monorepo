import { useCallback, useRef, useState } from 'react';
import { useWindowDimensions, type FlatList, type LayoutChangeEvent } from 'react-native';

/**
 * Chat-app style search at the top of a list: the list opens already scrolled
 * to its first row, with the search tucked just above it, and the person pulls
 * down to reveal it. Pulling further still triggers pull-to-refresh.
 *
 * `hideOffset` is the fixed height that scrolls out of view, so the list can
 * start at that position on its very first frame (no flash of the search).
 * Native snapping settles a half-way release open or closed with the
 * platform's own scroll physics. While `keepVisible` (focused or holding
 * text), snapping is off and the search is never tucked away.
 */
export function usePullToRevealSearch<T>({
  keepVisible,
  hideOffset,
}: {
  keepVisible: boolean;
  hideOffset: number;
}) {
  const listRef = useRef<FlatList<T>>(null);
  const { height: windowHeight } = useWindowDimensions();
  const [listHeight, setListHeight] = useState(0);
  const keepVisibleRef = useRef(keepVisible);
  keepVisibleRef.current = keepVisible;

  const hide = useCallback(
    (animated = true) => {
      if (keepVisibleRef.current) return;
      listRef.current?.scrollToOffset({ offset: hideOffset, animated });
    },
    [hideOffset],
  );

  const reveal = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, []);

  // Fixed for the list's lifetime: changing contentOffset later makes iOS jump.
  const initialContentOffset = useRef({ x: 0, y: hideOffset }).current;

  const onListLayout = useCallback((event: LayoutChangeEvent) => {
    setListHeight(Math.round(event.nativeEvent.layout.height));
    // Remounted mid-search (e.g. after a refresh): keep the search in view.
    if (keepVisibleRef.current) {
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, []);

  return {
    listRef,
    hide,
    reveal,
    onListLayout,
    /** Start below the search; pass as the list's `contentOffset`. */
    initialContentOffset,
    /**
     * Even a short list must scroll far enough to tuck the search away. Before
     * the list is measured, the window height stands in so the very first
     * frame can already start below the search.
     */
    contentMinHeight: (listHeight || windowHeight) + hideOffset,
    snapToOffsets: keepVisible ? undefined : [0, hideOffset],
  };
}
