import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import {
  Users,
  FileText,
  Mail,
  Globe,
  BookOpen,
  GraduationCap,
  Clock,
  Clock3,
  Presentation,
  ShieldUser,
  User,
  BriefcaseBusiness,
  Sunrise,
  Sun,
  Sunset,
  MoonStar,
  CircleOff,
  Award,
  Megaphone,
  Calendar,
  School,
  Heart,
  Sparkles,
  MessageCircle,
} from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { NativeSheet } from '@/components/sheets/native-sheet';
import type { UserProfileVM, ChildProfileVM, GradeLevel } from '@iconicedu/shared-types';
import { gradeLabel, normalizeCountryCode } from '@iconicedu/shared-types';
import { useTheme } from '@/providers/theme-provider';
import { avatarBgColor, getInitials } from './message-item';
import { RoleNameIndicator } from '@/components/profile/role-name-indicator';
import { apiGet } from '@/lib/api/http-client';
import { profileAvatarColors } from '@/lib/profile-avatar-colors';
import {
  formatLocalTimeText,
  type LocalTimePresenceStatus,
  resolveLocalTimeIconKey,
} from '@/lib/local-time-context';

import { AvatarImage } from '@/components/profile/avatar-image';
// ─── Helpers ──────────────────────────────────────────────────────────────────

type AboutField = {
  key: string;
  label: string;
  value: string;
  Icon: LucideIcon;
};

type ProfilePresenceRow = {
  profile_id: string;
  display_status?: string | null;
  last_seen_at?: string | null;
};

type ProfilePresenceSummary = {
  displayStatus?: string | null;
  lastSeenAt?: string | null;
};

function normalizePresenceStatus(value?: string | null): LocalTimePresenceStatus {
  if (
    value === 'online' ||
    value === 'busy' ||
    value === 'idle' ||
    value === 'away' ||
    value === 'offline'
  ) {
    return value;
  }
  return null;
}

export function roleLabelFromKind(kind: UserProfileVM['kind']): string {
  switch (kind) {
    case 'educator':
      return 'Teacher';
    case 'guardian':
      return 'Parent';
    case 'child':
      return 'Student';
    case 'staff':
      return 'Staff';
    case 'system':
      return 'System';
    default:
      return 'Member';
  }
}

export function roleIconFromKind(kind: UserProfileVM['kind']): LucideIcon {
  switch (kind) {
    case 'educator':
      return Presentation;
    case 'guardian':
      return ShieldUser;
    case 'child':
      return User;
    case 'staff':
      return BriefcaseBusiness;
    case 'system':
      return Sparkles;
    default:
      return Users;
  }
}

function getChildrenNames(user: UserProfileVM): string[] {
  if (user.kind === 'guardian' && user.children?.items?.length) {
    return user.children.items
      .map((child: ChildProfileVM) => child.profile.displayName)
      .filter(Boolean);
  }
  return [];
}

function localTimeIconFromKey(
  key: ReturnType<typeof resolveLocalTimeIconKey>,
): LucideIcon {
  switch (key) {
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
}

function formatRelativeLastSeen(iso?: string | null): string | null {
  if (!iso) return null;
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return null;

  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

function buildLastSeenLabel(
  user: UserProfileVM,
  presence?: ProfilePresenceSummary | null,
): string | null {
  const displayStatus = presence?.displayStatus ?? user.presence?.displayStatus ?? null;
  if (displayStatus === 'online') return 'Online now';
  const relative = formatRelativeLastSeen(
    presence?.lastSeenAt ?? user.presence?.lastSeenAt,
  );
  return relative ? `Last seen ${relative}` : null;
}

function buildAboutFields(
  user: UserProfileVM,
  presence?: ProfilePresenceSummary | null,
): AboutField[] {
  const countryCode = normalizeCountryCode(user.location?.countryCode);
  const fields: AboutField[] = [];

  const push = (
    key: string,
    label: string,
    value: string | null | undefined,
    Icon: LucideIcon,
  ) => {
    if (!value?.trim()) return;
    fields.push({ key, label, value: value.trim(), Icon });
  };

  push('bio', 'Bio', user.profile.bio, FileText);
  push('email', 'Email', user.profile.email ?? user.accountEmail ?? null, Mail);
  push(
    'localTime',
    'Current local time',
    formatLocalTimeText(user.prefs?.timezone),
    localTimeIconFromKey(
      resolveLocalTimeIconKey({
        timezone: user.prefs?.timezone,
        presenceStatus: normalizePresenceStatus(
          presence?.displayStatus ?? user.presence?.displayStatus ?? null,
        ),
      }),
    ),
  );
  push('lastSeen', 'Last seen', buildLastSeenLabel(user, presence), Clock);
  push('languages', 'Languages', user.prefs?.languagesSpoken?.join(', '), Globe);

  if (user.kind === 'educator') {
    push('headline', 'Headline', user.headline, Megaphone);
    push('subjects', 'Subjects', user.subjects?.join(', '), BookOpen);
    push(
      'grades',
      'Grades supported',
      user.gradesSupported
        ?.map((g: GradeLevel) => gradeLabel(g, countryCode))
        .filter(Boolean)
        .join(', '),
      GraduationCap,
    );
    push(
      'experience',
      'Experience',
      typeof user.experienceYears === 'number' ? `${user.experienceYears} years` : null,
      Clock,
    );
    push('education', 'Education', user.education, School);
    push(
      'certifications',
      'Certifications',
      user.certifications
        ?.map((c) => {
          if (c.issuer && c.year) return `${c.name} (${c.issuer}, ${c.year})`;
          if (c.issuer) return `${c.name} (${c.issuer})`;
          if (c.year) return `${c.name} (${c.year})`;
          return c.name;
        })
        .join(', '),
      Award,
    );
    push('curriculum', 'Curriculum', user.curriculumTags?.join(', '), BookOpen);
    push('badges', 'Badges', user.badges?.join(', '), Award);
  }

  if (user.kind === 'child') {
    push(
      'grade',
      'Grade',
      user.gradeLevel ? gradeLabel(user.gradeLevel, countryCode) : null,
      GraduationCap,
    );
    push('school', 'School', user.schoolName, School);
    push('schoolYear', 'School year', user.schoolYear, Calendar);
    push('parents', 'Parents', user.guardianNames?.join(', '), Users);
    push('interests', 'Interests', user.interests?.join(', '), Heart);
    push('strengths', 'Strengths', user.strengths?.join(', '), Sparkles);
    push('learning', 'Learning style', user.learningPreferences?.join(', '), BookOpen);
  }

  if (user.kind === 'guardian') {
    const names = getChildrenNames(user);
    push('children', 'Children', names.join(', '), Users);
  }

  if (user.kind === 'staff') {
    push('department', 'Department', user.department, Users);
    push('jobTitle', 'Job title', user.jobTitle, Award);
  }

  return fields;
}

// ─── Avatar (large) ───────────────────────────────────────────────────────────

// Same as the conversation/classroom info hero avatar.
const LARGE_AVATAR_SIZE = 72;

function LargeAvatar({
  user,
  avatarUrl,
}: {
  user: UserProfileVM;
  avatarUrl?: string | null;
}) {
  const avatar = user.profile.avatar;
  const name = user.profile.displayName;
  const url =
    avatarUrl !== undefined
      ? avatarUrl
      : avatar?.source === 'upload' || avatar?.source === 'external'
        ? (avatar.url ?? null)
        : null;
  const seed = avatar?.source === 'seed' ? (avatar.seed ?? user.ids.id) : user.ids.id;
  const avatarColors = profileAvatarColors({ seed, themeKey: user.ui?.themeKey });

  const fallback = (
    <View
      style={[s.largeAvatar, { backgroundColor: avatarBgColor(seed, user.ui?.themeKey) }]}
    >
      <Text style={[s.largeAvatarInitials, { color: avatarColors.fg }]}>
        {getInitials(name)}
      </Text>
    </View>
  );
  return url ? (
    <AvatarImage
      uri={url}
      style={s.largeAvatar}
      accessibilityLabel={name}
      fallback={fallback}
    />
  ) : (
    fallback
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

type ProfileSheetProps = {
  visible: boolean;
  user: UserProfileVM | null;
  onClose: () => void;
  onMessagePress?: () => void;
};

export type ProfileDetailRow = {
  key: string;
  label: string;
  value: string;
  Icon: LucideIcon;
};

type ProfilePreviewContentProps = {
  user: UserProfileVM;
  /** Fetch privacy settings and presence only while shown. */
  active: boolean;
  onMessagePress?: () => void;
  /** Context-specific rows (e.g. a supervised DM), drawn in the same card. */
  extraRows?: ProfileDetailRow[];
};

/**
 * The person preview — avatar, name, role chip and detail rows — shared by the
 * profile sheet (tapping someone in a feed) and the direct-message info sheet,
 * so both show the same data, icons and privacy (hide_role / hide_status).
 */
export function ProfilePreviewContent({
  user,
  active,
  onMessagePress,
  extraRows = [],
}: ProfilePreviewContentProps) {
  const { colors } = useTheme();
  const profileId = user.ids.id;
  const orgId = user.ids.orgId ?? '';
  const visibilityQuery = useQuery({
    queryKey: ['profile-visibility', profileId],
    queryFn: () =>
      apiGet<{ hide_role?: boolean; hide_status?: boolean; avatar_url?: string | null }>(
        `/profiles/${profileId}`,
      ),
    enabled: active && Boolean(profileId),
  });
  const hideRole = visibilityQuery.data?.hide_role !== false;
  const hideStatus = visibilityQuery.data?.hide_status !== false;
  const presenceQuery = useQuery({
    queryKey: ['profile-preview-presence', orgId, profileId],
    queryFn: async () => {
      const rows = await apiGet<ProfilePresenceRow[]>('/presence', {
        orgId,
        profileIds: profileId,
      });
      const row = rows[0] ?? null;
      return row
        ? {
            displayStatus: row.display_status ?? null,
            lastSeenAt: row.last_seen_at ?? null,
          }
        : null;
    },
    enabled: active && Boolean(orgId && profileId),
    staleTime: 30 * 1000,
  });

  const displayName = user.profile.displayName;
  const roleLabel = roleLabelFromKind(user.kind);
  const RoleIcon = roleIconFromKind(user.kind);
  const aboutFields = buildAboutFields(user, presenceQuery.data).filter(
    (field) => !hideStatus || field.key !== 'lastSeen',
  );
  const hasPresence = user.presence?.state?.emoji || user.presence?.state?.text;

  const detailRows: ProfileDetailRow[] = [...aboutFields, ...extraRows];

  return (
    <>
      {/* Header */}
      <View style={s.header}>
        <LargeAvatar user={user} avatarUrl={visibilityQuery.data?.avatar_url} />
        <RoleNameIndicator
          name={displayName}
          // The role chip below already says "Staff" etc.; don't tag the name too.
          role={null}
          iconSize={16}
          textStyle={[s.displayName, { color: colors.text }]}
          containerStyle={s.displayNameWrap}
          numberOfLines={2}
        />

        {!hideStatus && hasPresence && (
          <View style={[s.presenceBadge, { backgroundColor: colors.inkSubtle }]}>
            {user.presence?.state?.emoji ? (
              <Text style={s.presenceEmoji}>{user.presence.state.emoji}</Text>
            ) : null}
            {user.presence?.state?.text ? (
              <Text
                style={[s.presenceText, { color: colors.textMuted }]}
                numberOfLines={1}
              >
                {user.presence.state.text}
              </Text>
            ) : null}
          </View>
        )}

        {!hideRole && (
          <View style={[s.roleBadge, { backgroundColor: colors.inkSubtle }]}>
            <RoleIcon size={14} color={colors.textMuted} strokeWidth={2} />
            <Text style={[s.roleText, { color: colors.textMuted }]}>{roleLabel}</Text>
          </View>
        )}

        {onMessagePress ? (
          <TouchableOpacity
            style={[
              s.messageAction,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel={`Message ${displayName}`}
            onPress={onMessagePress}
          >
            <MessageCircle size={18} color={colors.text} />
            <Text style={[s.messageActionText, { color: colors.text }]}>Message</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Details — the same grouped card rows as conversation/classroom info */}
      {detailRows.length > 0 && (
        <View
          accessibilityRole="summary"
          accessibilityLabel="About"
          style={[
            s.section,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          {detailRows.map((field, index) => (
            <React.Fragment key={field.key}>
              {index > 0 ? (
                <View style={[s.rowSep, { backgroundColor: colors.border }]} />
              ) : null}
              <View style={s.row}>
                <View style={s.rowIcon}>
                  <field.Icon size={18} color={colors.textMuted} />
                </View>
                <Text style={[s.rowLabel, { color: colors.textMuted }]}>
                  {field.label}
                </Text>
                <Text style={[s.rowValue, { color: colors.text }]} numberOfLines={2}>
                  {field.value}
                </Text>
              </View>
            </React.Fragment>
          ))}
        </View>
      )}
    </>
  );
}

export function ProfileSheet({
  visible,
  user,
  onClose,
  onMessagePress,
}: ProfileSheetProps) {
  const { height: windowHeight } = useWindowDimensions();
  if (!user) return null;

  return (
    // A preview, not a page: sized to its content (avatar, name, a few detail
    // rows) and only scrolls if that ever outgrows most of the screen.
    <NativeSheet visible={visible} onClose={onClose}>
      <ScrollView
        style={{ maxHeight: windowHeight * 0.85 }}
        contentContainerStyle={s.scrollContent}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        bounces={false}
        showsVerticalScrollIndicator={false}
      >
        <ProfilePreviewContent
          user={user}
          active={visible}
          onMessagePress={onMessagePress}
        />
      </ScrollView>
    </NativeSheet>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

// Matches the conversation/classroom info sheet (channel-info-sheet.tsx):
// hero 20/24 padding with a 10pt gap, 72pt avatar, 24pt name; details in a
// bordered card inset 16pt with 16/14 rows and hairline separators.
const s = StyleSheet.create({
  scrollContent: {
    paddingBottom: 4,
  },
  header: {
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 20,
  },
  largeAvatar: {
    width: LARGE_AVATAR_SIZE,
    height: LARGE_AVATAR_SIZE,
    borderRadius: LARGE_AVATAR_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  largeAvatarInitials: {
    color: '#fff',
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: 0,
  },
  displayName: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
    textAlign: 'center',
  },
  displayNameWrap: {
    justifyContent: 'center',
    maxWidth: '100%',
  },
  presenceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  presenceEmoji: {
    fontSize: 15,
  },
  presenceText: {
    fontSize: 14,
    maxWidth: 200,
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  roleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  messageAction: {
    marginTop: 4,
    minWidth: 120,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  messageActionText: {
    fontSize: 15,
    fontWeight: '700',
  },
  section: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  rowSep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
  },
  rowIcon: { width: 24, alignItems: 'center' },
  rowLabel: { flex: 1, fontSize: 15 },
  rowValue: {
    fontSize: 15,
    fontWeight: '600',
    maxWidth: 200,
    textAlign: 'right',
  },
});
