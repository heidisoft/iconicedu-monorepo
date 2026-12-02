import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  cancelAnimation,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  scrollSample,
  settleTarget,
  SETTLE_DIRECTION_DELTA,
  stepCollapse,
} from '@/lib/messages/collapsible-header';

/** Critically damped: settles quickly with no bounce past open/collapsed. */
export const HEADER_SPRING = {
  mass: 1,
  damping: 34,
  stiffness: 340,
  overshootClamping: true,
} as const;

export type CollapsibleHeaderController = {
  /** 1 = open, 0 = collapsed. Driven on the UI thread by the active list. */
  progress: SharedValue<number>;
  /** Collapsible distance in px (the title area's height), set by the header. */
  range: SharedValue<number>;
  /** While true (e.g. keyboard open) scrolling leaves the header collapsed. */
  locked: SharedValue<boolean>;
  reduceMotion: boolean;
  /** Animate fully open (tab switch, keyboard closed). */
  expand: () => void;
  /** Animate to a state; used by the header itself. */
  animateTo: (target: number) => void;
  /** A list that can scroll back to its top registers it here. */
  setScrollToTop: (scrollToTop: (() => void) | null) => void;
  /** Tap on the collapsed header: scroll to the top where that makes sense, and open. */
  requestExpand: () => void;
};

export function animateHeaderTo(
  progress: SharedValue<number>,
  target: number,
  reduceMotion: boolean,
) {
  'worklet';
  progress.value = reduceMotion
    ? withTiming(target, { duration: 0 })
    : withSpring(target, HEADER_SPRING);
}

/** Owns the header's shared state; the screen passes it to the header and its lists. */
export function useCollapsibleHeader(): CollapsibleHeaderController {
  const progress = useSharedValue(1);
  const range = useSharedValue(0);
  const locked = useSharedValue(false);
  const reduceMotion = useReducedMotion();
  const scrollToTopRef = useRef<(() => void) | null>(null);

  return useMemo(
    () => ({
      progress,
      range,
      locked,
      reduceMotion,
      expand: () => animateHeaderTo(progress, 1, reduceMotion),
      animateTo: (target: number) => animateHeaderTo(progress, target, reduceMotion),
      setScrollToTop: (scrollToTop) => {
        scrollToTopRef.current = scrollToTop;
      },
      requestExpand: () => {
        scrollToTopRef.current?.();
        animateHeaderTo(progress, 1, reduceMotion);
      },
    }),
    [progress, range, locked, reduceMotion],
  );
}

type WorkletEventHandler = {
  registerForEvents: (tag: number) => void;
  unregisterFromEvents: (tag: number) => void;
};

type ScrollableNode = { getNativeScrollRef?: () => unknown } | null;

/**
 * Links a scroll view to the collapsible header on the UI thread. The list
 * keeps its own JS `onScroll`; this listens to the same native events through
 * Reanimated (the way `useScrollOffset` does), so the header follows the
 * finger without a JS round trip. Only drags and the momentum after them move
 * the header, so programmatic scrolls (jump to the newest message) never do.
 *
 * Pass `attach` as (or call it from) the list's `ref`. Lists also need
 * `scrollEventThrottle={16}` so native scroll events arrive every frame.
 */
export function useCollapsibleHeaderScroll(
  header: CollapsibleHeaderController | undefined,
  { inverted = false }: { inverted?: boolean } = {},
) {
  const enabled = Boolean(header);
  const animatedRef = useAnimatedRef();
  // Stand-ins keep the hook order stable while the header is off.
  const fallbackProgress = useSharedValue(1);
  const fallbackRange = useSharedValue(0);
  const fallbackLocked = useSharedValue(true);
  const progress = header?.progress ?? fallbackProgress;
  const range = header?.range ?? fallbackRange;
  const locked = header?.locked ?? fallbackLocked;
  const reduceMotion = header?.reduceMotion ?? false;

  const lastPosition = useSharedValue(0);
  const lastDelta = useSharedValue(0);
  const lastDistance = useSharedValue(0);
  const dragging = useSharedValue(false);
  const momentum = useSharedValue(false);

  const handler = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        const sample = scrollSample(
          event.contentOffset.y,
          event.contentSize.height,
          event.layoutMeasurement.height,
          inverted,
        );
        const delta = sample.position - lastPosition.value;
        lastPosition.value = sample.position;
        lastDistance.value = sample.distanceFromTop;
        if (locked.value || !(dragging.value || momentum.value) || delta === 0) return;
        lastDelta.value = delta;
        progress.value = stepCollapse(
          progress.value,
          delta,
          range.value,
          sample.distanceFromTop,
        );
      },
      onBeginDrag: (event) => {
        dragging.value = true;
        momentum.value = false;
        lastDelta.value = 0;
        // Take over from a settle that is still running.
        cancelAnimation(progress);
        lastPosition.value = scrollSample(
          event.contentOffset.y,
          event.contentSize.height,
          event.layoutMeasurement.height,
          inverted,
        ).position;
      },
      onEndDrag: () => {
        dragging.value = false;
        // Released while still: no momentum follows, so settle now.
        if (!locked.value && Math.abs(lastDelta.value) <= SETTLE_DIRECTION_DELTA) {
          animateHeaderTo(
            progress,
            settleTarget(
              progress.value,
              lastDelta.value,
              lastDistance.value,
              range.value,
            ),
            reduceMotion,
          );
        }
      },
      onMomentumBegin: () => {
        momentum.value = true;
      },
      onMomentumEnd: () => {
        momentum.value = false;
        if (locked.value || dragging.value) return;
        animateHeaderTo(
          progress,
          settleTarget(progress.value, lastDelta.value, lastDistance.value, range.value),
          reduceMotion,
        );
      },
    },
    [inverted, reduceMotion, progress, range, locked],
  );

  useEffect(() => {
    if (!enabled) return;
    const internal = (handler as unknown as { workletEventHandler?: WorkletEventHandler })
      .workletEventHandler;
    if (!internal) return;
    return animatedRef.observe((tag) => {
      if (typeof tag !== 'number') return;
      internal.registerForEvents(tag);
      return () => internal.unregisterFromEvents(tag);
    });
  }, [animatedRef, enabled, handler]);

  /** Ref callback: targets the native scroll view (not a refresh-control wrapper). */
  const attach = useCallback(
    (node: ScrollableNode) => {
      if (!node) return;
      const target = (node.getNativeScrollRef?.() ?? node) as Parameters<
        typeof animatedRef
      >[0];
      animatedRef(target);
    },
    [animatedRef],
  );

  /** `animatedRef` targets the native scroll view, for UI-thread `scrollTo`. */
  return { enabled, attach, animatedRef };
}
