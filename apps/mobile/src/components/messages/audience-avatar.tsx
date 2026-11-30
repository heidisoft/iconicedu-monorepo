import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { BriefcaseBusiness, Users, UsersRound } from 'lucide-react-native';
import type { MessageAudienceTone } from '@iconicedu/utils';
import type { AppColors } from '@/lib/theme';

/** Theme tokens for each audience tone: one colour family per audience, in both themes. */
export function audienceToneColors(
  tone: MessageAudienceTone,
  colors: AppColors,
): { bg: string; fg: string } {
  switch (tone) {
    case 'staff':
      return { bg: colors.periwinkle, fg: colors.periwinkleFg };
    case 'parent':
      return { bg: colors.peach, fg: colors.peachFg };
    case 'tutor':
      return { bg: colors.lime, fg: colors.limeFg };
    case 'student':
      return { bg: colors.pink, fg: colors.pinkFg };
    default:
      return { bg: colors.primarySubtle, fg: colors.primary };
  }
}

export type AudienceAvatarContent =
  | { kind: 'everyone' }
  | { kind: 'staff' }
  | { kind: 'group' }
  | { kind: 'initials'; initials: string };

/**
 * A round, colour-coded audience marker: an icon for Everyone, Staff and
 * whole groups, initials for a person, and a "+N" badge when more are picked.
 */
export function AudienceAvatar({
  tone,
  content,
  colors,
  size = 40,
  extraCount = 0,
  style,
  testID,
}: {
  tone: MessageAudienceTone;
  content: AudienceAvatarContent;
  colors: AppColors;
  size?: number;
  extraCount?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { bg, fg } = audienceToneColors(tone, colors);
  const iconSize = Math.round(size * 0.46);
  return (
    <View
      testID={testID}
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
        style,
      ]}
    >
      {content.kind === 'everyone' ? (
        <Users size={iconSize} color={fg} />
      ) : content.kind === 'staff' ? (
        <BriefcaseBusiness size={iconSize} color={fg} />
      ) : content.kind === 'group' ? (
        <UsersRound size={iconSize} color={fg} />
      ) : (
        <Text
          allowFontScaling={false}
          style={[styles.initials, { color: fg, fontSize: Math.round(size * 0.38) }]}
        >
          {content.initials}
        </Text>
      )}
      {extraCount > 0 ? (
        <View
          style={[styles.badge, { backgroundColor: colors.ink, borderColor: colors.bg }]}
        >
          <Text
            allowFontScaling={false}
            style={[styles.badgeText, { color: colors.inkForeground }]}
          >
            {`+${extraCount}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  initials: { fontWeight: '700' },
  badge: {
    position: 'absolute',
    right: -4,
    bottom: -3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontWeight: '700' },
});
