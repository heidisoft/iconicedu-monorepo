import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Defs, Mask, Rect } from 'react-native-svg';

/** A target's position in window coordinates, as returned by `measureInWindow`. */
export type SpotlightRect = { x: number; y: number; width: number; height: number };

export type SpotlightPlacement =
  | { kind: 'below'; top: number }
  | { kind: 'above'; bottom: number }
  | { kind: 'center' };

export type SpotlightColors = {
  backdrop: string;
  ring: string;
  card: string;
  title: string;
  body: string;
  muted: string;
  primary: string;
  primaryText: string;
  border: string;
};

const DEFAULT_COLORS: SpotlightColors = {
  backdrop: 'rgba(15, 23, 20, 0.72)',
  ring: '#ffffff',
  card: '#ffffff',
  title: '#1f2a26',
  body: '#3f4a44',
  muted: '#6b7469',
  primary: '#25493c',
  primaryText: '#ffffff',
  border: '#e4e6dd',
};

const CARD_MAX_WIDTH = 420;
const SIDE_MARGIN = 16;

/**
 * Moves a target measured with `measureInWindow` into the overlay's own
 * coordinates, given where the overlay's root measured with the same call.
 *
 * Both are measured in the same native window by the same API, so any offset
 * the platform applies (Android reports y below the status bar, whatever its
 * height on that device) is applied to both and cancels out here.
 */
export function toOverlayRect(
  target: SpotlightRect | null,
  origin: { x: number; y: number },
): SpotlightRect | null {
  if (!target) return null;
  return { ...target, x: target.x - origin.x, y: target.y - origin.y };
}

/**
 * Expands the target by `padding` and keeps the hole inside the window so a
 * target that touches an edge (a tab bar icon, a header button) is still framed.
 */
export function computeSpotlightHole(
  target: SpotlightRect | null,
  padding: number,
  window: { width: number; height: number },
): SpotlightRect | null {
  if (!target || target.width <= 0 || target.height <= 0) return null;
  const left = Math.max(0, target.x - padding);
  const top = Math.max(0, target.y - padding);
  const right = Math.min(window.width, target.x + target.width + padding);
  const bottom = Math.min(window.height, target.y + target.height + padding);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Places the explanation card on whichever side of the hole has more room,
 * measured inside the safe area. Without a hole the card is centred.
 */
export function computeSpotlightPlacement(input: {
  hole: SpotlightRect | null;
  windowHeight: number;
  gap: number;
  safeTop: number;
  safeBottom: number;
}): SpotlightPlacement {
  const { hole, windowHeight, gap, safeTop, safeBottom } = input;
  if (!hole) return { kind: 'center' };
  const holeBottom = hole.y + hole.height;
  const spaceAbove = hole.y - safeTop;
  const spaceBelow = windowHeight - safeBottom - holeBottom;
  if (spaceBelow >= spaceAbove) {
    return { kind: 'below', top: Math.max(safeTop, holeBottom) + gap };
  }
  return {
    kind: 'above',
    bottom: Math.max(safeBottom, windowHeight - hole.y) + gap,
  };
}

export type SpotlightOverlayProps = {
  visible: boolean;
  /**
   * The element to highlight, as `measureInWindow` reports it. The overlay
   * converts it to its own coordinates. `null` shows a centred card.
   */
  target: SpotlightRect | null;
  title: string;
  body: string;
  /** For example "2 of 5". */
  stepLabel?: string;
  primaryLabel?: string;
  onPrimary: () => void;
  backLabel?: string;
  /** Omit to hide the Back button (first step). */
  onBack?: () => void;
  skipLabel?: string;
  /** Omit to hide Skip (last step). Also used for the Android back button. */
  onSkip?: () => void;
  safeArea?: { top: number; bottom: number };
  padding?: number;
  radius?: number;
  colors?: Partial<SpotlightColors>;
  cardStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

/** How long to wait for the overlay's first self-measurement before showing anyway. */
const MEASURE_FALLBACK_MS = 250;

/**
 * Dims the screen except for one element and explains it in a card. The overlay
 * captures every touch so the tour can't be left half-way by tapping through.
 *
 * Render it last inside a full-screen container that also holds the screens it
 * describes. It is a plain absolutely positioned layer, not a `Modal`: a modal
 * is a separate native window on Android, whose coordinates don't match what
 * `measureInWindow` reports for the app's views, which put every highlight a
 * status bar's height too high. In the same window the overlay can measure
 * itself and convert targets exactly on any device.
 */
export function SpotlightOverlay({
  visible,
  target,
  title,
  body,
  stepLabel,
  primaryLabel = 'Next',
  onPrimary,
  backLabel = 'Back',
  onBack,
  skipLabel = 'Skip tour',
  onSkip,
  safeArea = { top: 0, bottom: 0 },
  padding = 8,
  radius = 14,
  colors: colorOverrides,
  cardStyle,
  testID = 'spotlight-overlay',
}: SpotlightOverlayProps) {
  const windowSize = useWindowDimensions();
  // The modal is edge-to-edge, so it is larger than the window on Android
  // (which excludes the system bars). Size and position everything from the
  // overlay's own root once it has laid out; the window is only a first guess.
  const rootRef = useRef<View>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [fallbackElapsed, setFallbackElapsed] = useState(false);
  const onRootLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((previous) =>
      previous && previous.width === width && previous.height === height
        ? previous
        : { width, height },
    );
    rootRef.current?.measureInWindow((x, y) => {
      setOrigin((previous) =>
        previous && previous.x === x && previous.y === y ? previous : { x, y },
      );
    });
  }, []);

  // Stay invisible until the overlay knows where it is, so a highlight never
  // flashes in the wrong place. Show anyway after a moment rather than risk a
  // tour that can't be seen or dismissed.
  useEffect(() => {
    if (!visible || origin) return;
    const timer = setTimeout(() => setFallbackElapsed(true), MEASURE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [origin, visible]);
  const positioned = Boolean(origin) || fallbackElapsed;

  // The Android back button skips the tour (or finishes it on the last step),
  // as the modal's onRequestClose used to.
  const onBackPress = onSkip ?? onPrimary;
  const onBackPressRef = useRef(onBackPress);
  onBackPressRef.current = onBackPress;
  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBackPressRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [visible]);

  const window = size ?? windowSize;
  const colors = { ...DEFAULT_COLORS, ...colorOverrides };
  const hole = computeSpotlightHole(
    toOverlayRect(target, origin ?? { x: 0, y: 0 }),
    padding,
    window,
  );
  const placement = computeSpotlightPlacement({
    hole,
    windowHeight: window.height,
    gap: 12,
    safeTop: safeArea.top + 8,
    safeBottom: safeArea.bottom + 8,
  });

  const placementStyle: ViewStyle =
    placement.kind === 'below'
      ? { top: placement.top }
      : placement.kind === 'above'
        ? { bottom: placement.bottom }
        : { top: 0, bottom: 0, justifyContent: 'center' };

  if (!visible) return null;

  return (
    <FadeInLayer
      rootRef={rootRef}
      shown={positioned}
      onLayout={onRootLayout}
      testID={testID}
    >
      <View style={StyleSheet.absoluteFill} testID={`${testID}-surface`}>
        <Svg
          width={window.width}
          height={window.height}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Defs>
            <Mask
              id="spotlight-mask"
              x="0"
              y="0"
              width={window.width}
              height={window.height}
              maskUnits="userSpaceOnUse"
            >
              <Rect x="0" y="0" width={window.width} height={window.height} fill="#fff" />
              {hole ? (
                <Rect
                  x={hole.x}
                  y={hole.y}
                  width={hole.width}
                  height={hole.height}
                  rx={radius}
                  ry={radius}
                  fill="#000"
                />
              ) : null}
            </Mask>
          </Defs>
          <Rect
            x="0"
            y="0"
            width={window.width}
            height={window.height}
            fill={colors.backdrop}
            mask="url(#spotlight-mask)"
          />
          {hole ? (
            <Rect
              testID={`${testID}-ring`}
              x={hole.x}
              y={hole.y}
              width={hole.width}
              height={hole.height}
              rx={radius}
              ry={radius}
              fill="none"
              stroke={colors.ring}
              strokeWidth={2}
            />
          ) : null}
        </Svg>

        <View
          pointerEvents="box-none"
          style={[styles.cardLane, placementStyle]}
          testID={`${testID}-placement-${placement.kind}`}
        >
          <View
            accessibilityViewIsModal
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: colors.border },
              cardStyle,
            ]}
          >
            {stepLabel ? (
              <Text style={[styles.stepLabel, { color: colors.muted }]}>{stepLabel}</Text>
            ) : null}
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: colors.title }]}
            >
              {title}
            </Text>
            <Text style={[styles.body, { color: colors.body }]}>{body}</Text>
            <View style={styles.actions}>
              {onSkip ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onSkip}
                  hitSlop={8}
                  style={styles.textButton}
                >
                  <Text style={[styles.textButtonLabel, { color: colors.muted }]}>
                    {skipLabel}
                  </Text>
                </Pressable>
              ) : null}
              <View style={styles.spacer} />
              {onBack ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onBack}
                  hitSlop={8}
                  style={[styles.secondaryButton, { borderColor: colors.border }]}
                >
                  <Text style={[styles.secondaryLabel, { color: colors.title }]}>
                    {backLabel}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={onPrimary}
                hitSlop={8}
                style={[styles.primaryButton, { backgroundColor: colors.primary }]}
              >
                <Text style={[styles.primaryLabel, { color: colors.primaryText }]}>
                  {primaryLabel}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </FadeInLayer>
  );
}

/**
 * The overlay's full-screen root: invisible until `shown`, then fades in.
 *
 * It owns its `Animated.Value` so the value lives exactly as long as the view it
 * drives. The view is remounted for every tour step, and React Native detaches
 * an unmounted view from its value a microtask later. A value that outlived the
 * view could start animating before that and reach for the unmounted view.
 */
function FadeInLayer({
  rootRef,
  shown,
  onLayout,
  testID,
  children,
}: {
  rootRef: React.RefObject<View | null>;
  shown: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
  testID: string;
  children: React.ReactNode;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!shown) return;
    const fade = Animated.timing(opacity, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, shown]);

  return (
    <Animated.View
      ref={rootRef}
      style={[StyleSheet.absoluteFill, styles.layer, { opacity }]}
      onLayout={onLayout}
      collapsable={false}
      // Catch every touch so the screen underneath can't be used mid-tour.
      onStartShouldSetResponder={() => true}
      testID={testID}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Above the screens and their native headers and tab bar on both platforms.
  layer: { zIndex: 1000, elevation: 1000 },
  cardLane: {
    position: 'absolute',
    left: SIDE_MARGIN,
    right: SIDE_MARGIN,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: CARD_MAX_WIDTH,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 12,
  },
  stepLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.3 },
  title: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  spacer: { flex: 1 },
  textButton: {
    paddingVertical: 10,
    paddingRight: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  textButtonLabel: { fontSize: 14, fontWeight: '600' },
  secondaryButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
  },
  secondaryLabel: { fontSize: 14, fontWeight: '600' },
  primaryButton: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    justifyContent: 'center',
  },
  primaryLabel: { fontSize: 14, fontWeight: '700' },
});
