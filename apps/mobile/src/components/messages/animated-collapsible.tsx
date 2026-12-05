import React, { useContext, useEffect, useRef, useState } from 'react';
import { StyleSheet, type LayoutChangeEvent, type View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { ListScrollAnchorContext } from './list-scroll-anchor';

/**
 * Critically damped and clamped: no bounce in a list. A spring (not a timing
 * curve) so a size change mid-animation, such as a skeleton giving way to the
 * real rows, keeps the current velocity instead of restarting from rest.
 */
const OPEN_SPRING = {
  damping: 30,
  stiffness: 220,
  mass: 1,
  overshootClamping: true,
} as const;
const CLOSE_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) } as const;
const FADE_IN = { duration: 220, easing: Easing.out(Easing.quad) } as const;
const FADE_OUT = { duration: 120, easing: Easing.out(Easing.quad) } as const;
/** Room kept between grown content and the bottom of the list. */
const ANCHOR_BOTTOM_MARGIN = 8;

/**
 * Scroll offset that keeps the content above a growing section still: the
 * list moves by as much as the section has grown, up to the room there was
 * below it (beyond that the section grows upward instead).
 */
export function anchoredScrollOffset(input: {
  startOffset: number;
  startHeight: number;
  height: number;
  roomBelow: number;
}) {
  'worklet';
  const grown = Math.max(0, input.height - input.startHeight);
  return input.startOffset + Math.min(grown, Math.max(0, input.roomBelow));
}

/**
 * Reveals its children by animating height on the UI thread, so the rows
 * around it in a list glide instead of jumping, and fades the content in. It
 * also smooths later size changes while open.
 *
 * Inside a message list (bottom-anchored, inverted) growing content would
 * push everything above it up. With `anchorTop`, opening instead keeps the
 * content above still and grows downward, by moving the list's scroll
 * position in step with the height on the UI thread. It only uses the room
 * there is below; past that it grows upward, so it never opens off screen.
 *
 * Content opened on first render snaps in, so a list that opens with a
 * section already expanded does not animate on load. With `instant`, every
 * opening and size change snaps (no spring, no fade, no list anchoring): for
 * sections that open on their own as data arrives, where many animating at
 * once would make the list jump. Children stay mounted until the collapse
 * finishes.
 */
export function AnimatedCollapsible({
  open,
  children,
  testID,
  anchorTop = false,
  instant = false,
}: {
  open: boolean;
  children: React.ReactNode;
  testID?: string;
  anchorTop?: boolean;
  /** Snap open/closed and through size changes instead of animating. */
  instant?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const listAnchor = useContext(ListScrollAnchorContext);
  const fallbackScrollRef = useAnimatedRef();
  const scrollRef = listAnchor?.scrollRef ?? fallbackScrollRef;
  const containerRef = useRef<View>(null);

  const [mounted, setMounted] = useState(open);
  const openRef = useRef(open);
  openRef.current = open;
  const height = useSharedValue(0);
  const opacity = useSharedValue(open ? 1 : 0);
  const contentHeight = useRef(0);
  // Snap (don't animate) the first measurement of content open from the start.
  const snapNextMeasure = useRef(open);

  // Anchoring state for the current opening (UI thread).
  const anchoring = useSharedValue(false);
  const anchorStartOffset = useSharedValue(0);
  const anchorStartHeight = useSharedValue(0);
  const anchorRoomBelow = useSharedValue(0);
  // The next growth is an opening that should anchor (measured first).
  const anchorPending = useRef(false);
  const measuring = useRef(false);

  useAnimatedReaction(
    () => height.value,
    (current) => {
      if (!anchoring.value) return;
      scrollTo(
        scrollRef,
        0,
        anchoredScrollOffset({
          startOffset: anchorStartOffset.value,
          startHeight: anchorStartHeight.value,
          height: current,
          roomBelow: anchorRoomBelow.value,
        }),
        false,
      );
    },
  );

  const instantRef = useRef(instant);
  instantRef.current = instant;

  const growTo = (target: number) => {
    if (reduceMotion || instantRef.current) {
      height.value = target;
      return;
    }
    height.value = withSpring(target, OPEN_SPRING, (finished) => {
      // The opening is over; later size changes don't move the list.
      if (finished) anchoring.value = false;
    });
  };

  /** Measures the room below, then starts growing with the list held still. */
  const openAnchored = () => {
    const container = containerRef.current;
    if (!listAnchor || !container || reduceMotion || instantRef.current) {
      anchorPending.current = false;
      growTo(contentHeight.current);
      return;
    }
    if (measuring.current) return;
    measuring.current = true;
    container.measureInWindow((_x, top) => {
      listAnchor.measureViewportBottom((bottom, viewportHeight) => {
        measuring.current = false;
        anchorPending.current = false;
        if (!openRef.current) return;
        anchorStartOffset.value = listAnchor.getScrollOffset();
        anchorStartHeight.value = height.value;
        // Never more than the visible list, whatever the measurement says.
        anchorRoomBelow.value = Math.min(
          viewportHeight,
          Math.max(0, bottom - ANCHOR_BOTTOM_MARGIN - top),
        );
        anchoring.value = true;
        growTo(contentHeight.current);
      });
    });
  };

  const grow = () => {
    if (anchorPending.current) openAnchored();
    else growTo(contentHeight.current);
  };

  useEffect(() => {
    if (open) {
      setMounted(true);
      anchorPending.current = anchorTop && !instant && !snapNextMeasure.current;
      opacity.value = reduceMotion || instant ? 1 : withTiming(1, FADE_IN);
      if (contentHeight.current) grow();
      return;
    }
    snapNextMeasure.current = false;
    anchorPending.current = false;
    anchoring.value = false;
    const snapClosed = reduceMotion || instant;
    opacity.value = snapClosed ? 0 : withTiming(0, FADE_OUT);
    const unmount = () => setMounted(false);
    height.value = withTiming(
      0,
      { ...CLOSE_TIMING, duration: snapClosed ? 0 : CLOSE_TIMING.duration },
      (finished) => {
        if (finished) runOnJS(unmount)();
      },
    );
    // grow/growTo only close over refs, shared values and reduceMotion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reduceMotion]);

  const onContentLayout = (event: LayoutChangeEvent) => {
    const next = Math.ceil(event.nativeEvent.layout.height);
    if (next === contentHeight.current) return;
    contentHeight.current = next;
    if (!open) return;
    if (snapNextMeasure.current) {
      snapNextMeasure.current = false;
      height.value = next;
      return;
    }
    grow();
  };

  const containerStyle = useAnimatedStyle(() => ({ height: height.value }));
  const contentStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  if (!mounted) return null;
  return (
    <Animated.View
      ref={containerRef}
      style={[styles.clip, containerStyle]}
      testID={testID}
    >
      {/* Absolute so it lays out at full height while the container animates. */}
      <Animated.View style={[styles.content, contentStyle]} onLayout={onContentLayout}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Stretch: the content is absolute, so it can't give the container a width.
  clip: { overflow: 'hidden', alignSelf: 'stretch' },
  content: { position: 'absolute', top: 0, left: 0, right: 0 },
});
