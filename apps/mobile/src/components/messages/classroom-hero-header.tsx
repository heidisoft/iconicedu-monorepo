import React, { useEffect, useMemo, useRef, useState } from 'react';
import { JoinButtonIcon } from '@/components/messages/join-button-icon';
import type { SessionJoinState } from '@/hooks/use-session-join-state';
import { useTourAnchor } from '@/components/tour/use-tour-anchor';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
} from 'react-native-reanimated';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ChevronLeft, MoreVertical } from 'lucide-react-native';
import { useTheme } from '@/providers/theme-provider';
import { ChannelTopicIconBadge } from '@/lib/learning-space-icons';
import { classroomHeaderTint } from '@/lib/classroom-theme-colors';
import { ClassroomHeaderPattern } from '@/components/messages/classroom-header-pattern';
import { profileAvatarColors } from '@/lib/profile-avatar-colors';
import {
  defaultExpandedParticipant,
  headerParticipantKey,
} from '@/lib/messages/header-participants';
import { ExpandableParticipantAvatar } from '@/components/messages/expandable-participant-avatar';
import { PulseBox } from '@/components/skeletons/pulse-box';
import {
  useLiveSessionJoin,
  type ResolveJoinHref,
} from '@/components/messages/live-session-join-dialog';
import {
  useCollapsibleHeader,
  type CollapsibleHeaderController,
} from '@/hooks/use-collapsible-header';
import { clampUnit } from '@/lib/messages/collapsible-header';

type ParticipantKind = 'educator' | 'guardian' | 'child' | 'staff' | 'system';

export type ClassroomHeroHeaderProps = {
  title: string;
  /** Subject line shown above the title (e.g. "Mathematics"). */
  subtitle?: string | null;
  participantProfiles?: Array<{
    name: string;
    kind: ParticipantKind;
    themeKey?: string | null;
  }> | null;
  currentProfileName?: string | null;
  currentProfileKind?: string | null;
  iconKey?: string | null;
  themeKey?: string | null;
  /** Uses the classroom hero treatment for the managed Support conversation. */
  isSupportChannel?: boolean;
  supportIsLive?: boolean;
  /**
   * Holds the title area collapsed (e.g. while the keyboard is open). Scroll
   * collapse is driven through `controller` instead.
   */
  collapsed?: boolean;
  /**
   * Shared collapse state (`useCollapsibleHeader`), also passed to the lists
   * under the header so they drive it on the UI thread while scrolling.
   */
  controller?: CollapsibleHeaderController;
  isReadOnly?: boolean;
  loading?: boolean;
  onBack: () => void;
  onMore?: () => void;
  liveJoinUrl?: string | null;
  sessionJoinState?: SessionJoinState;
  onJoinPress?: () => void;
  onResolveJoinHref?: ResolveJoinHref;
  /**
   * Full height of the header while expanded (top row + title area +
   * children). The header overlays the content, so screens reserve this much
   * space at the top of their scroll content.
   */
  onExpandedHeightChange?: (height: number) => void;
  /**
   * The class happening now or the next one, shown beside the avatars.
   * `label` is the formatted start ("Thu 4:00 PM"); hidden when null.
   */
  nextClass?: { label: string; isLive: boolean } | null;
  /** Opens the sessions list when the next-class chip is pressed. */
  onNextClassPress?: () => void;
  /** Registers Join and the next-class chip as classroom tour targets. */
  tourAnchors?: boolean;
  /** Rendered under the title area and pinned with it, e.g. the tab bar. */
  children?: React.ReactNode;
};

const MAX_STACKED_AVATARS = 5;
const AVATAR_SIZE = 30;
const TOP_ROW_HEIGHT = 52;

const ROLE_LABELS: Record<Exclude<ParticipantKind, 'system'>, [string, string]> = {
  educator: ['educator', 'educators'],
  child: ['student', 'students'],
  guardian: ['guardian', 'guardians'],
  staff: ['staff', 'staff'],
};
const ROLE_ORDER: Array<Exclude<ParticipantKind, 'system'>> = [
  'educator',
  'child',
  'guardian',
  'staff',
];

function normalizeName(name?: string | null) {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return name[0]?.toUpperCase() ?? '?';
}

/** Everyone else in the classroom, people first and system actors dropped. */
export function visibleClassroomParticipants(input: {
  participantProfiles?: ClassroomHeroHeaderProps['participantProfiles'];
  currentProfileName?: string | null;
  currentProfileKind?: string | null;
}) {
  const me = normalizeName(input.currentProfileName);
  return (input.participantProfiles ?? []).filter((participant) => {
    if (participant.kind === 'system') return false;
    const name = normalizeName(participant.name);
    if (!name) return false;
    return !(participant.kind === input.currentProfileKind && name === me);
  });
}

/** "1 educator · 2 students" — counts by role in a stable order. */
export function summarizeClassroomRoles(
  participants: Array<{ kind: ParticipantKind }>,
): string {
  return ROLE_ORDER.map((kind) => {
    const count = participants.filter((p) => p.kind === kind).length;
    if (!count) return null;
    const [one, many] = ROLE_LABELS[kind];
    return `${count} ${count === 1 ? one : many}`;
  })
    .filter(Boolean)
    .join(' · ');
}

/**
 * Classroom header that overlays the content. Its title area follows the
 * scroll on the UI thread (transform + opacity only, so the content below
 * never re-lays out) and settles open or collapsed when the scroll ends.
 * Tapping the collapsed title opens it again; the full details live in the
 * info sheet (`onMore`).
 */
export function ClassroomHeroHeader({
  title,
  subtitle,
  participantProfiles,
  currentProfileName,
  currentProfileKind,
  iconKey,
  themeKey,
  isSupportChannel = false,
  supportIsLive = false,
  collapsed = false,
  controller,
  isReadOnly = false,
  loading = false,
  onBack,
  onMore,
  liveJoinUrl,
  sessionJoinState,
  onJoinPress,
  onResolveJoinHref,
  onExpandedHeightChange,
  nextClass,
  onNextClassPress,
  tourAnchors = false,
  children,
}: ClassroomHeroHeaderProps) {
  const { colors, isDark } = useTheme();
  const joinTourAnchor = useTourAnchor(tourAnchors ? TOUR_ANCHORS.classroomJoin : null);
  const nextClassTourAnchor = useTourAnchor(
    tourAnchors ? TOUR_ANCHORS.classroomNextClass : null,
  );
  const moreTourAnchor = useTourAnchor(tourAnchors ? TOUR_ANCHORS.classroomMore : null);
  const insets = useSafeAreaInsets();
  const tint = useMemo(
    () => classroomHeaderTint(themeKey, { isDark, pageBg: colors.pageBg }),
    [themeKey, isDark, colors.pageBg],
  );
  const {
    canJoin,
    handleJoinPress,
    isResolvingJoin,
    dialog: joinDialog,
  } = useLiveSessionJoin({ liveJoinUrl, onResolveJoinHref, onJoinPress });

  const participants = useMemo(
    () =>
      visibleClassroomParticipants({
        participantProfiles,
        currentProfileName,
        currentProfileKind,
      }),
    [participantProfiles, currentProfileName, currentProfileKind],
  );
  const stacked = participants.slice(0, MAX_STACKED_AVATARS);
  const overflowCount = participants.length - stacked.length;
  // One avatar at a time shows its name. `undefined` keeps the rightmost
  // avatar expanded; `null` means the person collapsed it.
  const [expandedParticipantKey, setExpandedParticipantKey] = useState<
    string | null | undefined
  >(undefined);
  const expandedParticipant =
    expandedParticipantKey === undefined
      ? defaultExpandedParticipant(stacked)
      : (stacked.find(
          (participant) => headerParticipantKey(participant) === expandedParticipantKey,
        ) ?? null);

  const ownController = useCollapsibleHeader();
  const header = controller ?? ownController;
  const { progress, range, locked } = header;

  // Mirrors the shared progress for things only React can change
  // (accessibility, touch targets). Updates only when it crosses halfway.
  const [isCollapsed, setIsCollapsed] = useState(collapsed);
  useAnimatedReaction(
    () => progress.value < 0.5,
    (now, previous) => {
      if (now !== previous) runOnJS(setIsCollapsed)(now);
    },
  );

  // Keyboard (or any caller) holds it collapsed; on release, go back to where it was.
  const restoreToRef = useRef(1);
  const lastCollapsedRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (lastCollapsedRef.current === collapsed) return;
    const first = lastCollapsedRef.current === null;
    lastCollapsedRef.current = collapsed;
    if (collapsed) {
      restoreToRef.current = first ? 1 : progress.value >= 0.5 ? 1 : 0;
      locked.value = true;
      if (first) progress.value = 0;
      else header.animateTo(0);
      setIsCollapsed(true);
    } else {
      locked.value = false;
      if (!first) header.animateTo(restoreToRef.current);
    }
  }, [collapsed, header, locked, progress]);

  const [bodyHeight, setBodyHeight] = useState(0);
  const expandedHeightRef = useRef(0);
  useEffect(() => {
    range.value = bodyHeight;
  }, [bodyHeight, range]);

  const handleBodyLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.height);
    if (next > 0 && next !== bodyHeight) setBodyHeight(next);
  };
  const handleSheetLayout = (event: LayoutChangeEvent) => {
    // Layout ignores transforms, so this is always the expanded height.
    const next = Math.round(event.nativeEvent.layout.height);
    if (next > 0 && next !== expandedHeightRef.current) {
      expandedHeightRef.current = next;
      onExpandedHeightChange?.(next);
    }
  };

  const slideStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -range.value * (1 - clampUnit(progress.value)) }],
  }));
  // Fades out quickly in the first half of the collapse, as the title slides under the top row.
  const bodyContentStyle = useAnimatedStyle(() => {
    const p = clampUnit(progress.value);
    return { opacity: p <= 0.5 ? p * 0.3 : 0.15 + (p - 0.5) * 1.7 };
  });
  // The compact title only fades in over the last stretch of the collapse.
  const compactTitleStyle = useAnimatedStyle(() => {
    const p = clampUnit(progress.value);
    return { opacity: p >= 0.4 ? 0 : 1 - p / 0.4 };
  });

  // Expanded, the top row is see-through so the banner pattern runs to the top
  // edge; it fills in with the plain tint as the header collapses.
  const topRowFillStyle = useAnimatedStyle(() => {
    const p = clampUnit(progress.value);
    return { opacity: p >= 0.6 ? 0 : 1 - p / 0.6 };
  });

  const identityLabel = `Open ${title} details`;
  const topRowHeight = insets.top + TOP_ROW_HEIGHT;
  // Stable per class so its banner never reshuffles between visits.
  const patternSeed = `${themeKey ?? ''}|${iconKey ?? ''}|${title}`;

  return (
    <>
      <View
        testID="classroom-hero-header"
        style={styles.overlay}
        pointerEvents="box-none"
      >
        {/* Everything below the top row slides up under it. */}
        <Animated.View
          style={[styles.sheet, { backgroundColor: colors.pageBg }, slideStyle]}
          onLayout={handleSheetLayout}
        >
          {/* Banner: tint + pattern behind the top row and the title area. */}
          <View style={[styles.banner, { backgroundColor: tint.surface }]}>
            <ClassroomHeaderPattern
              seed={patternSeed}
              iconKey={iconKey}
              color={tint.accent}
              isDark={isDark}
            />
            <View style={{ height: topRowHeight }} />
            <View
              style={styles.bodyWrap}
              onLayout={handleBodyLayout}
              accessibilityElementsHidden={isCollapsed}
              importantForAccessibility={isCollapsed ? 'no-hide-descendants' : 'auto'}
            >
              <Animated.View style={[styles.body, bodyContentStyle]}>
                <TouchableOpacity
                  onPress={onMore}
                  disabled={!onMore}
                  activeOpacity={0.8}
                  accessibilityRole={onMore ? 'button' : undefined}
                  accessibilityLabel={onMore ? identityLabel : undefined}
                >
                  {loading ? (
                    <View style={styles.skeleton}>
                      <PulseBox width={96} height={12} radius={5} />
                      <PulseBox width={200} height={28} radius={8} />
                    </View>
                  ) : (
                    <>
                      <View style={styles.eyebrowRow}>
                        <ChannelTopicIconBadge
                          iconKey={iconKey}
                          size={24}
                          iconSize={13}
                          borderRadius={12}
                          backgroundColor={tint.accent}
                          color={tint.accentFg}
                        />
                        <Text
                          style={[styles.eyebrow, { color: colors.textMuted }]}
                          numberOfLines={1}
                        >
                          {isSupportChannel
                            ? supportIsLive
                              ? 'Support is live now'
                              : 'Support is not live right now'
                            : subtitle?.trim() || 'Classroom'}
                        </Text>
                      </View>
                      <Text
                        style={[styles.title, { color: colors.text }]}
                        numberOfLines={2}
                      >
                        {title}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>

                {isSupportChannel ? (
                  <Text style={[styles.supportHelp, { color: colors.textMuted }]}>
                    Ask us about payments, scheduling, or anything else. We’re here to
                    help.
                  </Text>
                ) : participants.length > 0 || nextClass ? (
                  <View style={styles.metaRow}>
                    {participants.length > 0 ? (
                      <View
                        style={[styles.avatarTray, { backgroundColor: tint.control }]}
                        accessibilityLabel={`${participants.length} people in this classroom`}
                      >
                        {stacked.map((participant, index) => {
                          const avatar = profileAvatarColors({
                            seed: participant.name,
                            themeKey: participant.themeKey,
                          });
                          const participantKey = headerParticipantKey(participant);
                          const isExpanded = expandedParticipant === participant;
                          return (
                            <ExpandableParticipantAvatar
                              key={participantKey}
                              name={participant.name}
                              initials={getInitials(participant.name)}
                              size={AVATAR_SIZE}
                              backgroundColor={avatar.bg}
                              foregroundColor={avatar.fg}
                              borderColor={tint.surface}
                              nameStyle={[styles.avatarName, { color: colors.text }]}
                              nameMaxWidth={140}
                              expanded={isExpanded}
                              onPress={() =>
                                setExpandedParticipantKey(
                                  isExpanded ? null : participantKey,
                                )
                              }
                              marginLeft={index === 0 ? 0 : -9}
                              zIndex={stacked.length - index}
                              nameTestID="classroom-hero-participant-name"
                            />
                          );
                        })}
                        {overflowCount > 0 ? (
                          <View
                            style={[
                              styles.avatar,
                              styles.avatarMore,
                              { backgroundColor: colors.card, borderColor: tint.surface },
                            ]}
                          >
                            <Text style={[styles.avatarMoreTxt, { color: colors.text }]}>
                              +{overflowCount}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                    {nextClass ? (
                      <TouchableOpacity
                        {...nextClassTourAnchor}
                        onPress={onNextClassPress}
                        disabled={!onNextClassPress}
                        activeOpacity={0.75}
                        accessibilityRole={onNextClassPress ? 'button' : undefined}
                        accessibilityLabel={
                          nextClass.isLive
                            ? 'Class is live now'
                            : `Next class ${nextClass.label}`
                        }
                        accessibilityHint={
                          onNextClassPress ? 'Opens the sessions list' : undefined
                        }
                        style={styles.nextClassChip}
                        testID="classroom-hero-next-class"
                      >
                        {nextClass.isLive ? (
                          <View
                            style={[styles.liveDot, { backgroundColor: colors.success }]}
                          />
                        ) : null}
                        <Text
                          style={[styles.nextClassText, { color: colors.textMuted }]}
                          numberOfLines={1}
                        >
                          {nextClass.isLive ? 'Live now' : `Next · ${nextClass.label}`}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </Animated.View>
            </View>
          </View>
          {children}
        </Animated.View>

        {/* Pinned top row — stays put while the title area slides beneath it. */}
        <View
          style={[
            styles.topRow,
            {
              paddingTop: insets.top,
              height: topRowHeight,
            },
          ]}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: tint.surface },
              topRowFillStyle,
            ]}
          />
          <TouchableOpacity
            style={[styles.roundBtn, { backgroundColor: tint.control }]}
            onPress={onBack}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <ChevronLeft size={24} color={colors.text} />
          </TouchableOpacity>

          <Animated.View
            style={[styles.compactTitleWrap, compactTitleStyle]}
            pointerEvents={isCollapsed ? 'auto' : 'none'}
          >
            {/* Tap to open the title area again (and scroll to the top where that applies). */}
            <TouchableOpacity
              testID="classroom-hero-compact-title"
              style={styles.compactTitleBtn}
              onPress={header.requestExpand}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`${title}, show header`}
              accessibilityState={{ expanded: false }}
              accessibilityElementsHidden={!isCollapsed}
              importantForAccessibility={isCollapsed ? 'auto' : 'no-hide-descendants'}
            >
              <ChannelTopicIconBadge
                iconKey={iconKey}
                size={28}
                iconSize={15}
                borderRadius={14}
                backgroundColor={tint.accent}
                color={tint.accentFg}
              />
              <Text
                style={[styles.compactTitle, { color: colors.text }]}
                numberOfLines={1}
              >
                {title}
              </Text>
              <ChevronDown size={18} color={colors.textMuted} />
            </TouchableOpacity>
          </Animated.View>

          {canJoin ? (
            <TouchableOpacity
              {...joinTourAnchor}
              style={[styles.joinPill, { backgroundColor: colors.action }]}
              onPress={handleJoinPress}
              disabled={isResolvingJoin || sessionJoinState?.disabled}
              activeOpacity={0.85}
              accessibilityLabel={
                isResolvingJoin
                  ? 'Joining live session'
                  : sessionJoinState?.disabled
                    ? sessionJoinState.label
                    : 'Join live session'
              }
              accessibilityState={{
                busy: isResolvingJoin,
                disabled: isResolvingJoin || sessionJoinState?.disabled,
              }}
            >
              <JoinButtonIcon
                loading={isResolvingJoin}
                size={15}
                color={colors.actionForeground}
              />
              <Text style={[styles.joinPillTxt, { color: colors.actionForeground }]}>
                {sessionJoinState?.label ?? 'Join'}
              </Text>
            </TouchableOpacity>
          ) : null}
          {!isReadOnly && onMore ? (
            <TouchableOpacity
              {...moreTourAnchor}
              style={[styles.roundBtn, { backgroundColor: tint.control }]}
              onPress={onMore}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={
                isSupportChannel ? 'Support options' : 'Classroom options'
              }
            >
              <MoreVertical size={20} color={colors.text} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
      {joinDialog}
    </>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    elevation: 10,
  },
  sheet: {},
  banner: {
    overflow: 'hidden',
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  bodyWrap: {},
  topRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  roundBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactTitleWrap: { flex: 1, minWidth: 0 },
  compactTitleBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compactTitle: { flexShrink: 1, fontSize: 17, fontWeight: '700' },
  joinPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  joinPillTxt: { fontSize: 14, fontWeight: '700' },
  body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 18, gap: 14 },
  skeleton: { gap: 10 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  eyebrow: { flexShrink: 1, fontSize: 14, fontWeight: '600', letterSpacing: 0.2 },
  title: { fontSize: 28, lineHeight: 33, fontWeight: '800', letterSpacing: -0.4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // Plain text pushed to the right end of the row (no pill); shrinks and
  // truncates before the avatar tray on narrow screens.
  nextClassChip: {
    marginLeft: 'auto',
    flexShrink: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: AVATAR_SIZE + 6,
    paddingHorizontal: 4,
  },
  // Plain helper copy under the support title; the live status is already in
  // the eyebrow, so no pill or dot here.
  supportHelp: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  nextClassText: { flexShrink: 1, fontSize: 13, fontWeight: '500' },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  avatarTray: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: AVATAR_SIZE,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  avatarName: { fontSize: 13, fontWeight: '600' },
  avatarMore: { marginLeft: -9 },
  avatarMoreTxt: { fontSize: 11, fontWeight: '700' },
});
