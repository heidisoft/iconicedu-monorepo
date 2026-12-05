import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JoinButtonIcon } from '@/components/messages/join-button-icon';
import type { SessionJoinState } from '@/hooks/use-session-join-state';
import { useTourAnchor } from '@/components/tour/use-tour-anchor';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';
import {
  Animated,
  Easing,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  type LayoutChangeEvent,
} from 'react-native';
import {
  ChevronLeft,
  Video,
  MoreVertical,
  Clock3,
  Sunrise,
  Sun,
  Sunset,
  MoonStar,
  CircleOff,
  CalendarDays,
} from 'lucide-react-native';
import { useTheme } from '@/providers/theme-provider';
import type { AppColors } from '@/lib/theme';
import { ChannelTopicIconBadge } from '@/lib/learning-space-icons';
import {
  MESSAGE_TITLE_FONT_SIZE,
  MESSAGE_TITLE_FONT_WEIGHT,
} from '@/lib/message-title-typography';
import { PulseBox } from '@/components/skeletons/pulse-box';
import { RoleAvatarBadge } from '@/components/profile/role-avatar-badge';
import { RoleNameIndicator } from '@/components/profile/role-name-indicator';
import type { PresenceDisplayStatus } from '@/hooks/use-online-profile-ids';
import { profileAvatarColors } from '@/lib/profile-avatar-colors';
import {
  defaultExpandedParticipant,
  headerParticipantKey,
} from '@/lib/messages/header-participants';
import { ExpandableParticipantAvatar } from '@/components/messages/expandable-participant-avatar';
import {
  useLiveSessionJoin,
  type ResolveJoinHref,
} from '@/components/messages/live-session-join-dialog';

import { AvatarImage } from '@/components/profile/avatar-image';
import { THEME_KEY_COLORS } from '@/lib/classroom-theme-colors';

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return name[0]?.toUpperCase() ?? '?';
}

export type ConversationHeaderProps = {
  title: string;
  subtitle?: string | null;
  studentProfiles?: Array<{ name: string; themeKey?: string | null }> | null;
  participantProfiles?: Array<{
    id?: string | null;
    name: string;
    kind: 'educator' | 'guardian' | 'child' | 'staff' | 'system';
    themeKey?: string | null;
  }> | null;
  currentProfileName?: string | null;
  currentProfileKind?: string | null;
  localTimeLabel?: string | null;
  localTimeIcon?:
    | 'clock'
    | 'morning'
    | 'day'
    | 'evening'
    | 'off-hours'
    | 'offline'
    | null;
  kind: 'dm' | 'channel' | 'space';
  avatarSeed?: string | null;
  avatarThemeKey?: string | null;
  avatarUrl?: string | null;
  avatarRole?: string | null;
  iconKey?: string | null;
  themeKey?: string | null;
  onBack: () => void;
  onCall?: () => void;
  onVideo?: () => void;
  onMore?: () => void;
  liveJoinUrl?: string | null;
  sessionJoinState?: SessionJoinState;
  onJoinPress?: () => void;
  /** Called to create/fetch a join href when no static `liveJoinUrl` is available. */
  onResolveJoinHref?: ResolveJoinHref;
  secondaryAvatarSeed?: string | null;
  secondaryAvatarThemeKey?: string | null;
  secondaryAvatarRole?: string | null;
  presenceStatus?: PresenceDisplayStatus | null;
  isSupportChannel?: boolean;
  supportIsLive?: boolean;
  supportHoursLabel?: string | null;
  isReadOnly?: boolean;
  loading?: boolean;
  /** The class happening now or the next one (`label`: "Thu 4:00 PM"). */
  nextClass?: { label: string; isLive: boolean } | null;
  /** Registers Join as a classroom tour target. */
  tourAnchors?: boolean;
};

type AutoScrollingInlineTextProps = {
  children: React.ReactNode;
  viewportStyle: object;
  trackStyle: object;
  contentStyle?: object;
  testIDPrefix?: string;
};

type HeaderParticipantProfile = NonNullable<
  ConversationHeaderProps['participantProfiles']
>[number];

type ParticipantGroupKind = HeaderParticipantProfile['kind'];

function normalizeDisplayName(name?: string | null): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildCompactStudentMeta(input: {
  studentProfiles?: Array<{ name: string; themeKey?: string | null }> | null;
  currentProfileName?: string | null;
  currentProfileKind?: string | null;
}) {
  const currentProfileName = normalizeDisplayName(input.currentProfileName);
  const visibleStudents =
    input.studentProfiles?.filter((student) => {
      const studentName = normalizeDisplayName(student.name);
      if (!studentName) return false;
      if (input.currentProfileKind === 'child' && studentName === currentProfileName) {
        return false;
      }
      return true;
    }) ?? [];

  return {
    leadStudent: visibleStudents[0] ?? null,
    remainingCount: Math.max(0, visibleStudents.length - 1),
    hasVisibleStudents: visibleStudents.length > 0,
  };
}

const MAX_HEADER_STACKED_AVATARS = 3;

const CLASSROOM_PARTICIPANT_GROUP_ORDER: ParticipantGroupKind[] = [
  'educator',
  'guardian',
  'child',
  'staff',
  'system',
];

function buildClassroomParticipantGroups(input: {
  participantProfiles?: ConversationHeaderProps['participantProfiles'];
  currentProfileName?: string | null;
  currentProfileKind?: string | null;
}) {
  const currentProfileName = normalizeDisplayName(input.currentProfileName);
  const visibleParticipants =
    input.participantProfiles?.filter((participant) => {
      const participantName = normalizeDisplayName(participant.name);
      if (!participantName) return false;
      if (
        input.currentProfileKind === participant.kind &&
        participantName === currentProfileName
      ) {
        return false;
      }
      return true;
    }) ?? [];

  return CLASSROOM_PARTICIPANT_GROUP_ORDER.map((kind) => ({
    kind,
    participants: visibleParticipants.filter((participant) => participant.kind === kind),
  })).filter((group) => group.participants.length > 0);
}

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    container: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 6,
      paddingVertical: 10,
      backgroundColor: C.pageBg,
      gap: 4,
    },
    containerElevated: {
      borderBottomWidth: 1,
      borderBottomColor: C.border,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: Platform.OS === 'ios' ? 0 : 0.08,
      shadowRadius: Platform.OS === 'ios' ? 0 : 6,
      elevation: Platform.OS === 'android' ? 3 : 0,
      zIndex: 2,
    },
    backBtn: {
      width: 40,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
    },
    avatarWrap: { position: 'relative', width: 42, height: 42, flexShrink: 0 },
    avatarCircle: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarTxt: { color: '#fff', fontWeight: '700', fontSize: 17, letterSpacing: 0 },
    onlineDot: {
      position: 'absolute',
      bottom: 0,
      right: 0,
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: C.success,
      borderWidth: 2,
      borderColor: C.pageBg,
    },
    statusBadge: {
      position: 'absolute',
      bottom: 0,
      right: 0,
      width: 12,
      height: 12,
      borderRadius: 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: C.pageBg,
    },
    groupWrap: { width: 52, height: 52, flexShrink: 0, position: 'relative' },
    groupBack: {
      position: 'absolute',
      right: 0,
      bottom: 0,
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: C.pageBg,
    },
    groupFront: {
      position: 'absolute',
      left: 0,
      top: 0,
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: C.pageBg,
    },
    groupTxt: { color: '#fff', fontWeight: '700', fontSize: 14 },
    groupBadgeFront: {},
    groupBadgeBack: {},
    channelAvatarStack: {
      height: 42,
      flexShrink: 0,
      flexDirection: 'row',
      alignItems: 'center',
    },
    channelAvatarName: { fontSize: 13, fontWeight: '600', color: C.text },
    iconBox: {
      flexShrink: 0,
    },
    titleBlock: {
      flex: 1,
      minWidth: 0,
      paddingLeft: 8,
      paddingRight: 8,
      justifyContent: 'center',
      gap: 2,
    },
    title: {
      fontSize: MESSAGE_TITLE_FONT_SIZE,
      fontWeight: MESSAGE_TITLE_FONT_WEIGHT,
      color: C.text,
      letterSpacing: 0,
    },
    subtitleRow: {
      flexShrink: 1,
      minWidth: 0,
    },
    subtitleText: { fontSize: 13, lineHeight: 17, color: C.textMuted },
    subtitleSeparator: { fontSize: 13, lineHeight: 17, color: C.textMuted },
    localTimeText: { fontSize: 13, lineHeight: 17, color: C.textMuted },
    nextClassLiveDot: { width: 7, height: 7, borderRadius: 4 },
    localTimeWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      alignSelf: 'center',
    },
    subtitleInlineContent: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
    },
    tooltipText: {
      fontSize: 13,
      lineHeight: 19,
      color: '#f8fafc',
    },
    subtitleButton: { alignSelf: 'stretch', minWidth: 0 },
    subtitleViewport: {
      overflow: 'hidden',
      flexShrink: 1,
      minWidth: 0,
    },
    subtitleTrack: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
    },
    titleSkeletonWrap: { gap: 6, paddingTop: 2 },
    actions: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
    actionBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 20,
    },
    joinPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 20,
      backgroundColor: C.tealBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: C.teal,
    },
    joinPillTxt: { fontSize: 14, fontWeight: '700', color: C.teal },
  });
}

// Muted name tints — the same earthy mid-tones as the avatar palette, chosen to
// stay legible (and not alarming) on both the light and dark header surface.
function themeTextColor(themeKey: string | null | undefined, fallback: string): string {
  const palette: Record<string, string> = {
    slate: '#667487',
    gray: '#6e737a',
    zinc: '#73737a',
    neutral: '#75726e',
    stone: '#7c756b',
    red: '#cc5b52',
    orange: '#cf7a4e',
    amber: '#c08a3e',
    yellow: '#b09a44',
    lime: '#86a049',
    green: '#4f9d62',
    emerald: '#3a9375',
    teal: '#3f978f',
    cyan: '#43919e',
    sky: '#5090bb',
    blue: '#547fb4',
    indigo: '#6266a8',
    violet: '#7a6aac',
    purple: '#8767a6',
    fuchsia: '#a5629a',
    pink: '#bd6a8c',
    rose: '#c56370',
  };
  return (themeKey && palette[themeKey]) || fallback;
}

function AutoScrollingInlineText({
  children,
  viewportStyle,
  trackStyle,
  contentStyle,
  testIDPrefix,
}: AutoScrollingInlineTextProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);

  const overflow = Math.max(0, contentWidth - viewportWidth);
  const shouldAnimate = overflow > 12;

  useEffect(() => {
    animationRef.current?.stop();
    translateX.stopAnimation();
    translateX.setValue(0);

    if (!shouldAnimate) {
      return;
    }

    const duration = Math.max(5000, overflow * 30);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.delay(1200),
        Animated.timing(translateX, {
          toValue: -overflow,
          duration,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
        Animated.delay(900),
        Animated.timing(translateX, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );

    animationRef.current = animation;
    animation.start();

    return () => {
      animation.stop();
    };
  }, [overflow, shouldAnimate, translateX]);

  const handleViewportLayout = useCallback((event: LayoutChangeEvent) => {
    setViewportWidth(event.nativeEvent.layout.width);
  }, []);

  const handleTrackLayout = useCallback((event: LayoutChangeEvent) => {
    setContentWidth(event.nativeEvent.layout.width);
  }, []);

  return (
    <View
      testID={testIDPrefix ? `${testIDPrefix}-viewport` : undefined}
      style={viewportStyle}
      onLayout={handleViewportLayout}
    >
      <Animated.View
        testID={testIDPrefix ? `${testIDPrefix}-track` : undefined}
        style={[trackStyle, { transform: [{ translateX }] }]}
        onLayout={handleTrackLayout}
      >
        <View style={contentStyle}>{children}</View>
      </Animated.View>
    </View>
  );
}

export function ConversationHeader({
  title,
  subtitle,
  studentProfiles,
  participantProfiles,
  currentProfileName,
  currentProfileKind,
  localTimeLabel,
  localTimeIcon,
  kind,
  avatarSeed,
  avatarThemeKey,
  avatarUrl,
  avatarRole,
  iconKey,
  themeKey,
  onBack,
  onCall: _onCall,
  onVideo,
  onMore,
  liveJoinUrl,
  sessionJoinState,
  onJoinPress,
  onResolveJoinHref,
  secondaryAvatarSeed,
  secondaryAvatarThemeKey,
  secondaryAvatarRole,
  presenceStatus,
  isSupportChannel = false,
  supportIsLive = false,
  supportHoursLabel,
  isReadOnly = false,
  loading = false,
  nextClass = null,
  tourAnchors = false,
}: ConversationHeaderProps) {
  const { colors } = useTheme();
  const joinTourAnchor = useTourAnchor(tourAnchors ? TOUR_ANCHORS.classroomJoin : null);
  const moreTourAnchor = useTourAnchor(tourAnchors ? TOUR_ANCHORS.classroomMore : null);
  const s = useMemo(() => makeStyles(colors), [colors]);
  const {
    handleJoinPress,
    isResolvingJoin,
    dialog: joinDialog,
  } = useLiveSessionJoin({ liveJoinUrl, onResolveJoinHref, onJoinPress });

  const isDm = kind === 'dm';
  const useElevatedHeader = kind !== 'space';
  const seed = avatarSeed ?? title;
  const avatarColors = profileAvatarColors({ seed, themeKey: avatarThemeKey });
  const secondaryAvatarColors = secondaryAvatarSeed
    ? profileAvatarColors({
        seed: secondaryAvatarSeed,
        themeKey: secondaryAvatarThemeKey,
      })
    : null;
  const iconTheme =
    !isDm && themeKey && THEME_KEY_COLORS[themeKey]
      ? THEME_KEY_COLORS[themeKey]
      : { bg: colors.inputBg, fg: colors.text };

  const presenceBadge = useMemo(() => {
    if (!presenceStatus || isReadOnly) return null;
    if (presenceStatus === 'online') {
      return <View style={s.onlineDot} />;
    }
    if (presenceStatus === 'away' || presenceStatus === 'idle') {
      return <View style={[s.statusBadge, { backgroundColor: colors.warning }]} />;
    }
    if (presenceStatus === 'busy') {
      return <View style={[s.statusBadge, { backgroundColor: colors.red }]} />;
    }
    return <View style={[s.statusBadge, { backgroundColor: colors.textMuted }]} />;
  }, [isReadOnly, presenceStatus, s, colors]);

  const compactStudentMeta = buildCompactStudentMeta({
    studentProfiles,
    currentProfileName,
    currentProfileKind,
  });
  const classroomParticipantGroups = buildClassroomParticipantGroups({
    participantProfiles,
    currentProfileName,
    currentProfileKind,
  });
  const stackedParticipants = classroomParticipantGroups
    .flatMap((group) => group.participants)
    .slice(0, MAX_HEADER_STACKED_AVATARS);
  const defaultParticipant = defaultExpandedParticipant(stackedParticipants);
  // One avatar at a time shows its name. `undefined` keeps the rightmost
  // avatar expanded; `null` means the person collapsed it.
  const [expandedParticipantKey, setExpandedParticipantKey] = useState<
    string | null | undefined
  >(undefined);
  const expandedParticipant =
    expandedParticipantKey === undefined
      ? defaultParticipant
      : (stackedParticipants.find(
          (participant) => headerParticipantKey(participant) === expandedParticipantKey,
        ) ?? null);
  const hasClassroomParticipantGroups = !isDm && classroomParticipantGroups.length > 0;
  const hasSubtitleStudents = !isDm && compactStudentMeta.hasVisibleStudents;
  const hasOtherSubtitleMeta = Boolean(
    (!hasClassroomParticipantGroups && (subtitle || hasSubtitleStudents)) ||
    localTimeLabel,
  );
  const showNextClass = !isDm && !isSupportChannel && !!nextClass;
  const hasSubtitleMeta = hasOtherSubtitleMeta || isSupportChannel || showNextClass;

  const LocalTimeIcon = useMemo(() => {
    switch (localTimeIcon) {
      case 'morning':
        return Sunrise;
      case 'day':
        return Sun;
      case 'evening':
        return Sunset;
      case 'off-hours':
        return MoonStar;
      case 'offline':
        return CircleOff;
      case 'clock':
      default:
        return Clock3;
    }
  }, [localTimeIcon]);

  const subtitleContent = isSupportChannel ? (
    <View style={s.subtitleInlineContent}>
      <View
        style={[
          s.onlineDot,
          {
            position: 'relative',
            bottom: undefined,
            right: undefined,
            borderWidth: 0,
            backgroundColor: supportIsLive ? colors.success : colors.textMuted,
          },
        ]}
      />
      <Text style={s.subtitleText}>
        {supportIsLive ? 'Support is live now' : 'Support is not live right now'}
      </Text>
      <Text style={s.subtitleSeparator}>{' · '}</Text>
      <Text style={s.subtitleText}>
        {supportHoursLabel ?? 'Support hours vary by team availability'}
      </Text>
    </View>
  ) : (
    <View style={s.subtitleRow}>
      <AutoScrollingInlineText
        viewportStyle={s.subtitleViewport}
        trackStyle={s.subtitleTrack}
        contentStyle={s.subtitleInlineContent}
        testIDPrefix="conversation-subtitle"
      >
        {showNextClass && nextClass ? (
          <View style={s.localTimeWrap} testID="conversation-header-next-class">
            {nextClass.isLive ? (
              <View style={[s.nextClassLiveDot, { backgroundColor: colors.success }]} />
            ) : (
              <CalendarDays size={12} color={colors.textMuted} strokeWidth={2} />
            )}
            <Text style={s.localTimeText}>
              {nextClass.isLive ? 'Live now' : `Next · ${nextClass.label}`}
            </Text>
            {hasOtherSubtitleMeta ? (
              <Text style={s.subtitleSeparator}>{' \u00b7 '}</Text>
            ) : null}
          </View>
        ) : null}
        {!hasClassroomParticipantGroups && hasSubtitleStudents ? (
          <>
            <Text
              style={[
                s.subtitleText,
                {
                  color: themeTextColor(
                    compactStudentMeta.leadStudent?.themeKey,
                    colors.textMuted,
                  ),
                },
              ]}
            >
              {compactStudentMeta.leadStudent?.name}
            </Text>
            {compactStudentMeta.remainingCount > 0 ? (
              <Text
                style={s.subtitleText}
              >{` +${compactStudentMeta.remainingCount} more`}</Text>
            ) : null}
          </>
        ) : null}
        {!!subtitle && !hasClassroomParticipantGroups && hasSubtitleStudents && (
          <Text style={s.subtitleSeparator}>{' \u00b7 '}</Text>
        )}
        {!!subtitle && !hasClassroomParticipantGroups ? (
          <Text style={s.subtitleText}>{subtitle}</Text>
        ) : null}
        {!hasClassroomParticipantGroups &&
        !!(subtitle || hasSubtitleStudents) &&
        !!localTimeLabel ? (
          <Text style={s.subtitleSeparator}>{' \u00b7 '}</Text>
        ) : null}
        {!!localTimeLabel && (
          <View style={s.localTimeWrap}>
            <LocalTimeIcon size={12} color={colors.textMuted} strokeWidth={2} />
            <Text style={s.localTimeText}>{localTimeLabel}</Text>
          </View>
        )}
      </AutoScrollingInlineText>
    </View>
  );

  const titleContent = loading ? (
    <View style={s.titleSkeletonWrap}>
      <PulseBox width={148} height={16} radius={5} />
      <PulseBox width={96} height={12} radius={5} />
    </View>
  ) : (
    <>
      <RoleNameIndicator
        name={secondaryAvatarSeed ? `${secondaryAvatarSeed} <> ${title}` : title}
        role={avatarRole}
        iconSize={14}
        textStyle={s.title}
        numberOfLines={1}
      />
      {hasSubtitleMeta && subtitleContent}
    </>
  );
  const identityPress = onMore;
  const identityLabel = `Open ${title} details`;

  return (
    <>
      <View style={[s.container, useElevatedHeader ? s.containerElevated : null]}>
        <TouchableOpacity style={s.backBtn} onPress={onBack} hitSlop={8}>
          <ChevronLeft size={28} color={colors.text} />
        </TouchableOpacity>

        {isDm && secondaryAvatarSeed ? (
          <TouchableOpacity
            style={s.groupWrap}
            onPress={identityPress}
            disabled={!identityPress}
            activeOpacity={0.75}
            accessibilityRole={identityPress ? 'button' : undefined}
            accessibilityLabel={identityPress ? identityLabel : undefined}
          >
            <View
              style={[
                s.groupBack,
                { backgroundColor: secondaryAvatarColors?.bg ?? avatarColors.bg },
              ]}
            >
              <Text
                style={[
                  s.groupTxt,
                  { color: secondaryAvatarColors?.fg ?? avatarColors.fg },
                ]}
              >
                {getInitials(secondaryAvatarSeed)}
              </Text>
            </View>
            <RoleAvatarBadge
              role={secondaryAvatarRole}
              size={14}
              style={s.groupBadgeBack}
            />
            {avatarUrl ? (
              <AvatarImage uri={avatarUrl} style={s.groupFront} />
            ) : (
              <View style={[s.groupFront, { backgroundColor: avatarColors.bg }]}>
                <Text style={[s.groupTxt, { color: avatarColors.fg }]}>
                  {getInitials(title)}
                </Text>
              </View>
            )}
            <RoleAvatarBadge role={avatarRole} size={14} style={s.groupBadgeFront} />
          </TouchableOpacity>
        ) : isDm ? (
          <TouchableOpacity
            style={s.avatarWrap}
            onPress={identityPress}
            disabled={!identityPress}
            activeOpacity={0.75}
            accessibilityRole={identityPress ? 'button' : undefined}
            accessibilityLabel={identityPress ? identityLabel : undefined}
          >
            {avatarUrl ? (
              <AvatarImage uri={avatarUrl} style={s.avatarCircle} />
            ) : (
              <View style={[s.avatarCircle, { backgroundColor: avatarColors.bg }]}>
                <Text style={[s.avatarTxt, { color: avatarColors.fg }]}>
                  {getInitials(title)}
                </Text>
              </View>
            )}
            {presenceBadge}
            <RoleAvatarBadge role={avatarRole} size={16} />
          </TouchableOpacity>
        ) : !isSupportChannel && hasClassroomParticipantGroups ? (
          <View style={s.channelAvatarStack} accessibilityLabel="Channel participants">
            {stackedParticipants.map((participant, index) => {
              const participantColors = profileAvatarColors({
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
                  size={34}
                  backgroundColor={participantColors.bg}
                  foregroundColor={participantColors.fg}
                  borderColor={colors.pageBg}
                  nameStyle={s.channelAvatarName}
                  nameMaxWidth={96}
                  expanded={isExpanded}
                  onPress={() =>
                    setExpandedParticipantKey(isExpanded ? null : participantKey)
                  }
                  marginLeft={index ? -8 : 0}
                  zIndex={stackedParticipants.length - index}
                  nameTestID="conversation-header-participant-name"
                />
              );
            })}
          </View>
        ) : (
          <TouchableOpacity
            onPress={identityPress}
            disabled={!identityPress}
            activeOpacity={0.75}
            accessibilityRole={identityPress ? 'button' : undefined}
            accessibilityLabel={identityPress ? identityLabel : undefined}
          >
            <ChannelTopicIconBadge
              iconKey={iconKey}
              size={42}
              iconSize={22}
              borderRadius={21}
              backgroundColor={iconTheme.bg}
              color={iconTheme.fg}
              style={s.iconBox}
            />
          </TouchableOpacity>
        )}

        {identityPress ? (
          <TouchableOpacity
            style={s.titleBlock}
            onPress={identityPress}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={identityLabel}
          >
            {titleContent}
          </TouchableOpacity>
        ) : (
          <View style={s.titleBlock}>{titleContent}</View>
        )}

        {(liveJoinUrl || onResolveJoinHref || !isReadOnly) && (
          <View style={s.actions}>
            {liveJoinUrl || onResolveJoinHref ? (
              <TouchableOpacity
                {...joinTourAnchor}
                style={s.joinPill}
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
                <JoinButtonIcon loading={isResolvingJoin} size={14} color={colors.teal} />
                <Text style={s.joinPillTxt}>{sessionJoinState?.label ?? 'Join'}</Text>
              </TouchableOpacity>
            ) : !isReadOnly && onVideo ? (
              <TouchableOpacity style={s.actionBtn} onPress={onVideo} hitSlop={8}>
                <Video size={20} color={colors.text} />
              </TouchableOpacity>
            ) : null}
            {!isReadOnly && (
              <TouchableOpacity
                {...moreTourAnchor}
                style={s.actionBtn}
                onPress={onMore}
                hitSlop={8}
              >
                <MoreVertical size={22} color={colors.text} />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {joinDialog}
    </>
  );
}
