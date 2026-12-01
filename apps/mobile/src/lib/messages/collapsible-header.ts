/**
 * Scroll-linked collapsible header ("quick return", Material's
 * scroll|enterAlways|snap): the title area follows the finger 1:1 in both
 * directions, clamped between open and collapsed, and settles to the nearer
 * state (or the direction of travel) when the scroll ends. Being near the top
 * of the content always opens it.
 *
 * `progress` is 1 when open and 0 when collapsed. `position` grows as the
 * finger swipes up (content moves up), so the same maths serves normal and
 * inverted lists. Every function is a worklet so it runs on the UI thread
 * inside the scroll handler; they stay plain functions for tests.
 */

/** Below this much movement per event the scroll counts as "stopped". */
export const SETTLE_DIRECTION_DELTA = 2;

export function clampUnit(value: number): number {
  'worklet';
  return Math.min(Math.max(value, 0), 1);
}

/** Clamp overscroll (iOS bounce, pull-to-refresh) so it never moves the header. */
export function clampOffset(offset: number, maxOffset: number): number {
  'worklet';
  return Math.min(Math.max(offset, 0), Math.max(maxOffset, 0));
}

/**
 * Where a scroll sample sits, independent of list direction.
 * - `position` grows when the finger swipes up.
 * - `distanceFromTop` is how far the visual top of the content is above the viewport.
 */
export function scrollSample(
  rawOffset: number,
  contentHeight: number,
  viewportHeight: number,
  inverted: boolean,
): { position: number; distanceFromTop: number } {
  'worklet';
  const maxOffset = Math.max(0, contentHeight - viewportHeight);
  const offset = clampOffset(rawOffset, maxOffset);
  // Inverted lists start at the visual bottom: swiping up lowers the offset,
  // and their visual top is the far end of the offset range.
  return {
    position: inverted ? -offset : offset,
    distanceFromTop: inverted ? maxOffset - offset : offset,
  };
}

/** One scroll step: move the header by the same distance the content moved. */
export function stepCollapse(
  progress: number,
  delta: number,
  range: number,
  distanceFromTop: number,
): number {
  'worklet';
  if (range <= 0) return 1;
  const followed = clampUnit(progress - delta / range);
  // Near the top there is no room to hide it: open it in step with the content.
  const openAtTop = clampUnit(1 - distanceFromTop / range);
  return Math.max(followed, openAtTop);
}

/**
 * Where to rest when the scroll ends: open near the top of the content (the
 * reserved space would otherwise show as a gap), else the way the finger was
 * going, else the nearer state.
 */
export function settleTarget(
  progress: number,
  lastDelta: number,
  distanceFromTop: number,
  range: number,
): 0 | 1 {
  'worklet';
  if (range <= 0 || distanceFromTop < range / 2) return 1;
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  if (lastDelta > SETTLE_DIRECTION_DELTA) return 0;
  if (lastDelta < -SETTLE_DIRECTION_DELTA) return 1;
  return progress >= 0.5 ? 1 : 0;
}
