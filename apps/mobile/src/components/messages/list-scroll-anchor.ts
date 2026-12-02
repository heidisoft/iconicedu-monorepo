import { createContext } from 'react';
import type { AnimatedRef } from 'react-native-reanimated';

/**
 * Lets content inside a message list keep itself still on screen while it
 * grows (an inline thread opening), by adjusting the list's scroll position
 * on the UI thread in step with its height.
 */
export type ListScrollAnchor = {
  /** The list's native scroll view, for Reanimated `scrollTo`. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scrollRef: AnimatedRef<any>;
  /** Current content offset (from the list's own scroll events). */
  getScrollOffset: () => number;
  /** The list viewport's bottom edge (window coordinates) and its height. */
  measureViewportBottom: (callback: (bottom: number, height: number) => void) => void;
};

export const ListScrollAnchorContext = createContext<ListScrollAnchor | null>(null);
