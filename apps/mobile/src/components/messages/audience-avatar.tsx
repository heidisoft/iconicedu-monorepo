import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { UserLock, Users } from 'lucide-react-native';
import { AvatarImage } from '@/components/profile/avatar-image';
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
  | { kind: 'person'; avatarUrl?: string | null };

/**
 * A round, colour-coded audience marker: a group icon for Everyone, a
 * locked-user icon for a private audience (Staff, a group or a person), the
 * person's photo when they have one, and a "+N" badge when more are picked.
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
        <Users size={iconSize} color={fg} testID="audience-icon-everyone" />
      ) : content.kind === 'person' && content.avatarUrl ? (
        <AvatarImage
          uri={content.avatarUrl}
          testID="audience-photo"
          style={{ width: size, height: size, borderRadius: size / 2 }}
          fallback={<UserLock size={iconSize} color={fg} />}
        />
      ) : (
        <UserLock size={iconSize} color={fg} testID="audience-icon-private" />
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
