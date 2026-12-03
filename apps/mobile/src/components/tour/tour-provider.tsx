import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SpotlightOverlay, type SpotlightRect } from '@iconicedu/ui-native';
import { AnalyticsEvent } from '@iconicedu/utils';
import { NativeSheet } from '@/components/sheets/native-sheet';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';
import { PRESENTATION_PRIORITY, usePresentationSlot } from '@/lib/presentation-slot';
import { resolveTourRole } from '@/lib/tour/tour-role';
import {
  readTourOutcome,
  writeTourOutcome,
  type TourScope,
} from '@/lib/tour/tour-storage';
import type {
  TourDefinition,
  TourId,
  TourOutcome,
  TourRole,
} from '@/lib/tour/tour-types';
import { useAnalytics } from '@/providers/analytics-provider';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

/** Anything `useTourAnchor` can hand over: a host `View` in practice. */
export type MeasurableAnchor = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

type TourSource = 'auto' | 'replay';
type TourMode = 'spotlight' | 'list';

type ActiveTour = {
  definition: TourDefinition;
  scope: TourScope;
  source: TourSource;
  mode: TourMode;
  index: number;
  onFinish?: (outcome: TourOutcome) => void;
};

export type StartTourOptions = {
  /** `replay` ignores the saved outcome, for "Take the tour again". */
  source?: TourSource;
  /** Runs once when the tour ends, after its outcome is recorded. */
  onFinish?: (outcome: TourOutcome) => void;
};

/**
 * A target counts as on screen when its centre is inside the window. Anything
 * else (a tile scrolled out of a horizontal row, a hidden tab's content) can't
 * be spotlighted meaningfully, so its step is skipped.
 */
export function isRectOnScreen(
  rect: { x: number; y: number; width: number; height: number },
  window: { width: number; height: number },
): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  return (
    centerX >= 0 && centerX <= window.width && centerY >= 0 && centerY <= window.height
  );
}

export type TourContextValue = {
  isEnabled: boolean;
  /** The tour audience for the signed-in profile, or null when no tour applies. */
  role: TourRole | null;
  activeTourId: TourId | null;
  startTour: (definition: TourDefinition, options?: StartTourOptions) => Promise<boolean>;
  stopTour: () => void;
  registerAnchor: (id: string, ref: RefObject<MeasurableAnchor | null>) => () => void;
  notifyAnchorLayout: (id: string) => void;
  /** The saved outcome for this profile, or null when the tour was never finished. */
  getTourOutcome: (definition: TourDefinition) => Promise<TourOutcome | null>;
  /** Records a tour as skipped without showing it, for "Not now" invitations. */
  dismissTour: (definition: TourDefinition) => Promise<void>;
  /** Increments whenever a saved outcome changes, so readers can refresh. */
  outcomeRevision: number;
};

const noop = () => {};
const DISABLED_CONTEXT: TourContextValue = {
  isEnabled: false,
  role: null,
  activeTourId: null,
  startTour: async () => false,
  stopTour: noop,
  registerAnchor: () => noop,
  notifyAnchorLayout: noop,
  getTourOutcome: async () => null,
  dismissTour: async () => {},
  outcomeRevision: 0,
};

/** Anchor ids a step accepts, in order of preference. */
function stepAnchorIds(step: TourDefinition['steps'][number] | undefined): string[] {
  if (!step?.anchor) return [];
  return typeof step.anchor === 'string' ? [step.anchor] : [...step.anchor];
}

const TourContext = createContext<TourContextValue | null>(null);

const SPOTLIGHT_BACKDROP = 'rgba(10, 16, 14, 0.72)';

export type TourProviderProps = {
  children: React.ReactNode;
  /** How long a step waits for its anchor to mount and lay out before it is skipped. */
  anchorTimeoutMs?: number;
  pollIntervalMs?: number;
};

export function TourProvider({
  children,
  anchorTimeoutMs = 1500,
  pollIntervalMs = 120,
}: TourProviderProps) {
  const isEnabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableMobileAppTour);
  const { account, profile, isViewingAsChild } = useFamilyView();
  const analytics = useAnalytics();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();

  const orgId = (account?.org_id as string | undefined) ?? '';
  const profileId = (profile?.id as string | undefined) ?? '';
  const role = resolveTourRole(profile?.kind as string | undefined, { isViewingAsChild });

  /** Per id, every mounted registration; the newest (topmost screen) is tried first. */
  const anchors = useRef(new Map<string, RefObject<MeasurableAnchor | null>[]>());
  const [outcomeRevision, setOutcomeRevision] = useState(0);
  const [active, setActive] = useState<ActiveTour | null>(null);
  const activeRef = useRef<ActiveTour | null>(null);
  activeRef.current = active;
  const starting = useRef(false);
  /** Indices actually shown, so Back returns to the last real step. */
  const history = useRef<number[]>([]);
  const skippedCount = useRef(0);
  const [target, setTarget] = useState<SpotlightRect | null>(null);
  const [ready, setReady] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);

  const granted = usePresentationSlot(
    'tour',
    PRESENTATION_PRIORITY.tour,
    active !== null,
  );

  const trackProps = useCallback((tour: ActiveTour) => {
    const step = tour.definition.steps[tour.index];
    return {
      tour_id: tour.definition.id,
      tour_version: tour.definition.version,
      step_id: step?.id,
      step_index: tour.index,
      step_count: tour.definition.steps.length,
      source: tour.source,
      mode: tour.mode,
    };
  }, []);

  const finish = useCallback(
    (outcome: TourOutcome) => {
      const current = activeRef.current;
      if (!current) return;
      activeRef.current = null;
      setActive(null);
      setTarget(null);
      setReady(false);
      analytics.capture(
        outcome === 'completed'
          ? AnalyticsEvent.TOUR_COMPLETED
          : AnalyticsEvent.TOUR_SKIPPED,
        trackProps(current),
      );
      void writeTourOutcome(
        current.scope,
        current.definition.id,
        current.definition.version,
        outcome,
      )
        .catch(() => {
          /* Storage unavailable: the tour may show again, which is harmless. */
        })
        .finally(() => setOutcomeRevision((revision) => revision + 1));
      current.onFinish?.(outcome);
    },
    [analytics, trackProps],
  );

  const moveTo = useCallback(
    (index: number) => {
      const current = activeRef.current;
      if (!current) return;
      if (index >= current.definition.steps.length) {
        finish('completed');
        return;
      }
      setReady(false);
      setTarget(null);
      const next = { ...current, index };
      activeRef.current = next;
      setActive(next);
    },
    [finish],
  );

  const next = useCallback(() => {
    const current = activeRef.current;
    if (current) moveTo(current.index + 1);
  }, [moveTo]);

  const back = useCallback(() => {
    if (history.current.length < 2) return;
    history.current.pop();
    moveTo(history.current[history.current.length - 1]!);
  }, [moveTo]);

  const skipMissingStep = useCallback(() => {
    const current = activeRef.current;
    if (!current) return;
    skippedCount.current += 1;
    // Past the last step this ends the tour, so a missing anchor never strands anyone.
    moveTo(current.index + 1);
  }, [moveTo]);

  // Resolve the current step's anchor, waiting briefly for it to mount (for
  // example after the screen behind it finishes loading).
  useEffect(() => {
    if (!active || active.mode !== 'spotlight') return;
    const step = active.definition.steps[active.index];
    if (!step) return;
    if (!step.anchor) {
      setTarget(null);
      setReady(true);
      return;
    }
    const anchorIds = stepAnchorIds(step);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attemptCount = 0;
    const startedAt = Date.now();

    // Try each candidate in preference order (and, per id, the newest
    // registration first); the first one on screen wins.
    const measureFrom = (
      candidates: RefObject<MeasurableAnchor | null>[],
      index: number,
      attemptId: number,
    ) => {
      if (cancelled || attemptId !== attemptCount || index >= candidates.length) return;
      const node = candidates[index]?.current;
      if (!node) {
        measureFrom(candidates, index + 1, attemptId);
        return;
      }
      node.measureInWindow((x, y, width, height) => {
        if (cancelled || attemptId !== attemptCount) return;
        if (!isRectOnScreen({ x, y, width, height }, window)) {
          measureFrom(candidates, index + 1, attemptId);
          return;
        }
        if (timer) clearTimeout(timer);
        setTarget((previous) =>
          previous &&
          previous.x === x &&
          previous.y === y &&
          previous.width === width &&
          previous.height === height
            ? previous
            : { x, y, width, height },
        );
        setReady(true);
      });
    };

    const attempt = () => {
      if (cancelled) return;
      if (Date.now() - startedAt >= anchorTimeoutMs) {
        skipMissingStep();
        return;
      }
      timer = setTimeout(attempt, pollIntervalMs);
      attemptCount += 1;
      const candidates = anchorIds.flatMap((id) =>
        [...(anchors.current.get(id) ?? [])].reverse(),
      );
      measureFrom(candidates, 0, attemptCount);
    };
    attempt();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [active, anchorTimeoutMs, layoutTick, pollIntervalMs, skipMissingStep, window]);

  // Record each step once, when it is actually on screen.
  useEffect(() => {
    if (!active || !ready || !granted) return;
    if (history.current[history.current.length - 1] === active.index) return;
    history.current.push(active.index);
    analytics.capture(AnalyticsEvent.TOUR_STEP_VIEWED, trackProps(active));
  }, [active, analytics, granted, ready, trackProps]);

  const startTour = useCallback(
    async (definition: TourDefinition, options: StartTourOptions = {}) => {
      const source = options.source ?? 'auto';
      if (!isEnabled || !role || !orgId || !profileId) return false;
      if (definition.id.split('.')[1] !== role) return false;
      if (definition.steps.length === 0) return false;
      if (activeRef.current || starting.current) return false;
      starting.current = true;
      try {
        const scope = { orgId, profileId };
        if (source === 'auto') {
          const outcome = await readTourOutcome(
            scope,
            definition.id,
            definition.version,
          ).catch(
            // If we can't tell whether it was seen, don't risk repeating it.
            () => 'skipped' as const,
          );
          if (outcome) return false;
        }
        const [screenReader, reduceMotion] = await Promise.all([
          AccessibilityInfo.isScreenReaderEnabled(),
          AccessibilityInfo.isReduceMotionEnabled(),
        ]).catch(() => [false, false]);
        if (activeRef.current) return false;

        const tour: ActiveTour = {
          definition,
          scope,
          source,
          mode: screenReader || reduceMotion ? 'list' : 'spotlight',
          index: 0,
          onFinish: options.onFinish,
        };
        history.current = [];
        skippedCount.current = 0;
        setReady(false);
        setTarget(null);
        activeRef.current = tour;
        setActive(tour);
        analytics.capture(AnalyticsEvent.TOUR_STARTED, trackProps(tour));
        return true;
      } finally {
        starting.current = false;
      }
    },
    [analytics, isEnabled, orgId, profileId, role, trackProps],
  );

  // A different person (or "View as") means the running tour no longer applies.
  useEffect(() => {
    const current = activeRef.current;
    if (!current) return;
    if (current.scope.orgId !== orgId || current.scope.profileId !== profileId || !role) {
      activeRef.current = null;
      setActive(null);
      setReady(false);
      setTarget(null);
    }
  }, [orgId, profileId, role]);

  const registerAnchor = useCallback(
    (id: string, ref: RefObject<MeasurableAnchor | null>) => {
      anchors.current.set(id, [...(anchors.current.get(id) ?? []), ref]);
      return () => {
        const remaining = (anchors.current.get(id) ?? []).filter((item) => item !== ref);
        if (remaining.length) anchors.current.set(id, remaining);
        else anchors.current.delete(id);
      };
    },
    [],
  );

  const notifyAnchorLayout = useCallback((id: string) => {
    const current = activeRef.current;
    if (stepAnchorIds(current?.definition.steps[current.index]).includes(id)) {
      setLayoutTick((tick) => tick + 1);
    }
  }, []);

  const getTourOutcome = useCallback(
    async (definition: TourDefinition) => {
      if (!orgId || !profileId) return null;
      return readTourOutcome(
        { orgId, profileId },
        definition.id,
        definition.version,
      ).catch(() => null);
    },
    [orgId, profileId],
  );

  const dismissTour = useCallback(
    async (definition: TourDefinition) => {
      if (!orgId || !profileId) return;
      analytics.capture(AnalyticsEvent.TOUR_SKIPPED, {
        tour_id: definition.id,
        tour_version: definition.version,
        step_id: null,
        step_index: -1,
        step_count: definition.steps.length,
        source: 'invite',
        mode: null,
      });
      await writeTourOutcome(
        { orgId, profileId },
        definition.id,
        definition.version,
        'skipped',
      ).catch(() => {});
      setOutcomeRevision((revision) => revision + 1);
    },
    [analytics, orgId, profileId],
  );

  const stopTour = useCallback(() => finish('skipped'), [finish]);

  const value = useMemo<TourContextValue>(
    () => ({
      isEnabled,
      role,
      activeTourId: active?.definition.id ?? null,
      startTour,
      stopTour,
      registerAnchor,
      notifyAnchorLayout,
      getTourOutcome,
      dismissTour,
      outcomeRevision,
    }),
    [
      active,
      dismissTour,
      getTourOutcome,
      isEnabled,
      notifyAnchorLayout,
      outcomeRevision,
      registerAnchor,
      role,
      startTour,
      stopTour,
    ],
  );

  const step = active?.definition.steps[active.index];
  const total = active ? active.definition.steps.length - skippedCount.current : 0;
  const position = history.current.includes(active?.index ?? -1)
    ? history.current.indexOf(active!.index) + 1
    : history.current.length + 1;
  const isLast = active ? active.index === active.definition.steps.length - 1 : false;

  return (
    <TourContext.Provider value={value}>
      {children}
      {active && step && active.mode === 'spotlight' ? (
        <SpotlightOverlay
          visible={granted && ready}
          target={target}
          title={step.title}
          body={step.body}
          stepLabel={total > 1 ? `${Math.min(position, total)} of ${total}` : undefined}
          primaryLabel={isLast ? 'Done' : 'Next'}
          onPrimary={next}
          onBack={
            history.current.some((index) => index !== active.index) ? back : undefined
          }
          onSkip={isLast ? undefined : stopTour}
          safeArea={{ top: insets.top, bottom: insets.bottom }}
          colors={{
            backdrop: SPOTLIGHT_BACKDROP,
            ring: '#ffffff',
            card: colors.card,
            title: colors.text,
            body: colors.text,
            muted: colors.textMuted,
            primary: colors.action,
            primaryText: colors.actionForeground,
            border: colors.border,
          }}
          testID="tour-spotlight"
        />
      ) : null}
      {active && active.mode === 'list' ? (
        <TourListSheet
          visible={granted}
          definition={active.definition}
          onDone={() => finish('completed')}
        />
      ) : null}
    </TourContext.Provider>
  );
}

/**
 * Screen-reader and reduce-motion fallback: the same steps as a plain,
 * scrollable list that VoiceOver and TalkBack read in order.
 */
function TourListSheet({
  visible,
  definition,
  onDone,
}: {
  visible: boolean;
  definition: TourDefinition;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  return (
    <NativeSheet visible={visible} onClose={onDone} testID="tour-list-sheet">
      <ScrollView contentContainerStyle={listStyles.content}>
        {definition.steps.map((item) => (
          <View key={item.id} style={listStyles.item}>
            <Text
              accessibilityRole="header"
              style={[listStyles.title, { color: colors.text }]}
            >
              {item.title}
            </Text>
            <Text style={[listStyles.body, { color: colors.textMuted }]}>
              {item.body}
            </Text>
          </View>
        ))}
        <TouchableOpacity
          accessibilityRole="button"
          onPress={onDone}
          style={[listStyles.button, { backgroundColor: colors.action }]}
        >
          <Text style={[listStyles.buttonLabel, { color: colors.actionForeground }]}>
            Got it
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </NativeSheet>
  );
}

const listStyles = StyleSheet.create({
  content: { paddingHorizontal: 24, paddingBottom: 24, gap: 16 },
  item: { gap: 4 },
  title: { fontSize: 17, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 21 },
  button: { marginTop: 8, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  buttonLabel: { fontSize: 16, fontWeight: '700' },
});

/** Tour controls. Outside a `TourProvider` every call is a safe no-op. */
export function useTour(): TourContextValue {
  return useContext(TourContext) ?? DISABLED_CONTEXT;
}
