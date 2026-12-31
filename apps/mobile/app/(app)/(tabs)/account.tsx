import { NativeSheet } from '@/components/sheets/native-sheet';
import React, { useMemo, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Alert,
  RefreshControl,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  User,
  Mail,
  Sun,
  MapPin,
  Bell,
  Users,
  Shield,
  LogOut,
  ArrowRightLeft,
  Check,
  ChevronRight,
  Compass,
  GraduationCap,
  Home,
  MessageCircle,
  CreditCard,
  CalendarPlus,
  Hash,
  History,
  LifeBuoy,
} from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { Card, SettingsRow } from '@iconicedu/ui-native';
import { useAuth } from '@/providers/auth-provider';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';
import { useAccount } from '@/hooks/use-account';
import { useBillingFamilies } from '@/hooks/use-billing-families';
import { useTutorTeaching } from '@/hooks/use-tutor-teaching';
import { useOrgPermissions } from '@/hooks/use-org-permissions';
import { useProfile } from '@/hooks/use-profile';
import type { AppColors } from '@/lib/theme';
import { createHeaderSurface } from '@/lib/header-surface';
import { ProfileSkeleton } from '@/components/skeletons';
import { QueryError } from '@/components/errors/query-error';
import { profileAvatarColors } from '@/lib/profile-avatar-colors';
import { formatBuildFingerprint, getMobileBuildInfo } from '@/lib/build-info';

import { AvatarImage } from '@/components/profile/avatar-image';
import { useScreenTour, useTourReplays } from '@/components/tour/use-screen-tour';
import { useTourAnchor } from '@/components/tour/use-tour-anchor';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';
import type { TourKind } from '@/lib/tour/tour-types';
import { useIsFocused } from '@react-navigation/native';
// ─── Helpers ─────────────────────────────────────────────────────────────────

function resolveAvatarColor(
  themeKey?: string | null,
  seed?: string | null,
): { bg: string; fg: string } {
  return profileAvatarColors({ seed: seed ?? 'default', themeKey });
}

const FAMILY_SWITCH_BOTTOM_PADDING = 18;

function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'U';
  const words = trimmed.split(/\s+/);
  if (words.length >= 2) {
    return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase();
  }
  return trimmed[0]?.toUpperCase() ?? 'U';
}

function makeStyles(C: AppColors) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: C.pageBg },
    header: {
      ...createHeaderSurface(C.pageBg, C.border),
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 10,
    },
    pageTitle: { fontSize: 30, fontWeight: '800', color: C.text, letterSpacing: 0 },
    scroll: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 20 },

    // Profile card
    profileCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      overflow: 'hidden',
    },
    profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18 },
    avatarWrap: {
      width: 56,
      height: 56,
      borderRadius: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },
    avatarTxt: { color: '#ffffff', fontWeight: '800', fontSize: 24 },
    profileInfo: { flex: 1, gap: 3 },
    profileName: { fontSize: 19, fontWeight: '700', color: C.text },
    profileEmail: { fontSize: 14, color: C.textMuted },

    // Section
    sectionLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: C.textFaint,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      paddingHorizontal: 4,
      marginBottom: -8,
    },
    card: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.card,
      overflow: 'hidden',
    },
    divider: { height: 1, backgroundColor: C.border, marginLeft: 60 },
    guideSheet: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 32, gap: 6 },
    guideTitle: { fontSize: 20, fontWeight: '700', color: C.text },
    guideSubtitle: { fontSize: 15, lineHeight: 21, color: C.textMuted, marginBottom: 10 },
    guideRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 20,
      paddingVertical: 14,
      paddingLeft: 20,
      paddingRight: 16,
      minHeight: 64,
    },
    guideText: { flex: 1, minWidth: 0, gap: 2 },
    guideLabel: { fontSize: 16, fontWeight: '600', color: C.text },
    guideDescription: { fontSize: 13, lineHeight: 18, color: C.textMuted },
    rowTrailingText: {
      fontSize: 14,
      fontWeight: '600',
      color: C.textMuted,
      maxWidth: 160,
    },
    familySwitchSheetContent: {
      paddingBottom: FAMILY_SWITCH_BOTTOM_PADDING,
    },
    familySwitchCard: {
      padding: 18,
      gap: 12,
    },
    familySwitchHeader: {
      gap: 4,
    },
    familySwitchTitle: {
      fontSize: 20,
      fontWeight: '800',
      color: C.text,
    },
    familySwitchSubtitle: {
      fontSize: 14,
      color: C.textMuted,
      lineHeight: 18,
    },
    familySwitchList: {
      gap: 12,
    },
    familySwitchAvatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    familySwitchAvatarText: {
      color: '#ffffff',
      fontSize: 15,
      fontWeight: '800',
    },
    switchOption: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: C.border,
      backgroundColor: C.bg,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    switchOptionActive: {
      borderColor: C.teal,
      backgroundColor: C.tealBg,
    },
    switchOptionText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    switchOptionLabel: {
      fontSize: 15,
      fontWeight: '700',
      color: C.text,
    },
    switchOptionSubtext: {
      fontSize: 13,
      color: C.textMuted,
    },
    buildFooter: { gap: 2, marginTop: 4 },
    version: { textAlign: 'center', fontSize: 13, color: C.textFaint },
    buildFingerprint: {
      textAlign: 'center',
      fontSize: 12,
      color: C.textFaint,
      paddingHorizontal: 12,
      lineHeight: 17,
    },
  });
}

const TOUR_REPLAY_ICONS: Record<TourKind, typeof User> = {
  home: Home,
  messages: MessageCircle,
  notifications: Bell,
  account: User,
  classroom: GraduationCap,
};

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function AccountScreen() {
  const { user, signOut } = useAuth();
  const { familySwitchOptions, switchFamilyView, isViewingAsChild } = useFamilyView();
  const { colors } = useTheme();
  const tourReplays = useTourReplays();
  const { height: windowHeight } = useWindowDimensions();
  const {
    data: account,
    isPending: accountLoading,
    isError: accountError,
    refetch: refetchAccount,
  } = useAccount();
  const {
    data: profile,
    isPending: profileLoading,
    isError: profileError,
    refetch: refetchProfile,
  } = useProfile();
  const { hasAddOn } = useOrgPermissions();
  const router = useRouter();

  // ── Account tour (enable-mobile-app-tour) ──
  const isFocused = useIsFocused();
  const scrollRef = useRef<ScrollView>(null);
  const helpSectionY = useRef(0);
  const familySectionY = useRef(0);
  const revealAt = (y: React.MutableRefObject<number>) => () =>
    scrollRef.current?.scrollTo({ y: Math.max(0, y.current - 40), animated: false });
  // Steps before Family and Help sit at the top, so they scroll back up.
  const revealTop = () => scrollRef.current?.scrollTo({ y: 0, animated: false });
  const familySwitchTourAnchor = useTourAnchor(TOUR_ANCHORS.accountFamilySwitch, {
    reveal: revealTop,
  });
  const profileTourAnchor = useTourAnchor(TOUR_ANCHORS.accountProfile, {
    reveal: revealTop,
  });
  // Family and Help sit lower down, so they scroll into view for their steps.
  const familyTourAnchor = useTourAnchor(TOUR_ANCHORS.accountFamily, {
    reveal: revealAt(familySectionY),
  });
  const helpTourAnchor = useTourAnchor(TOUR_ANCHORS.accountHelp, {
    reveal: revealAt(helpSectionY),
  });
  useScreenTour('account', { ready: isFocused && !accountLoading && !profileLoading });

  const s = useMemo(() => makeStyles(colors), [colors]);
  const buildInfo = useMemo(() => getMobileBuildInfo(), []);
  const buildFingerprint = useMemo(() => formatBuildFingerprint(buildInfo), [buildInfo]);

  const [refreshing, setRefreshing] = useState(false);
  const [familySwitchOpen, setFamilySwitchOpen] = useState(false);
  const [guidesOpen, setGuidesOpen] = useState(false);
  // The chosen guide starts once the sheet has fully gone, so it never
  // navigates or spotlights underneath a closing sheet.
  const pendingGuide = useRef<(() => void) | null>(null);
  const [switchingProfileId, setSwitchingProfileId] = useState<string | null>(null);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([refetchAccount(), refetchProfile()]).finally(() => setRefreshing(false));
  }, [refetchAccount, refetchProfile]);

  const acc = account as Record<string, unknown> | undefined;
  const prof = profile as Record<string, unknown> | undefined;

  const displayName =
    (prof?.display_name as string) ??
    (prof?.first_name as string) ??
    user?.email?.split('@')[0] ??
    'User';
  const initial = displayName[0]?.toUpperCase() ?? 'U';
  const avatarUrl = prof?.avatar_url as string | null | undefined;
  const { bg: avatarBg, fg: avatarFg } = resolveAvatarColor(
    prof?.ui_theme_key as string | null,
    (prof?.avatar_seed as string | null) ?? user?.id ?? user?.email,
  );
  const profileKind = (prof?.kind as string) ?? (acc?.primary_role as string);
  const isGuardian = profileKind === 'guardian';
  // Shown only while tutoring booking is on for the organization (the API decides).
  const billingFamilies = useBillingFamilies(
    (account?.org_id as string | undefined) ?? null,
    isGuardian && !isViewingAsChild,
  );
  const showBilling = Boolean(billingFamilies.data);
  // Tutors manage availability, away times and rates while booking is on.
  const tutorTeaching = useTutorTeaching(
    (account?.org_id as string | undefined) ?? null,
    profileKind === 'educator' && !isViewingAsChild,
  );
  const showTeaching = tutorTeaching.data === true;
  const showBrowseChannels = hasAddOn('community_channels');
  const activeFamilySwitchOption =
    familySwitchOptions.find((option) => option.isActive) ?? null;
  const canSwitchFamilyView = familySwitchOptions.length > 1;
  const handleFamilySwitch = useCallback(
    async (childProfileId: string | null) => {
      const nextId = childProfileId ?? '__parent__';
      setSwitchingProfileId(nextId);
      try {
        await switchFamilyView(childProfileId);
        await Promise.all([refetchAccount(), refetchProfile()]);
        setFamilySwitchOpen(false);
      } catch (error) {
        Alert.alert(
          'Unable to switch profile',
          error instanceof Error ? error.message : 'Please try again.',
        );
      } finally {
        setSwitchingProfileId(null);
      }
    },
    [refetchAccount, refetchProfile, switchFamilyView],
  );

  if (accountLoading || profileLoading || refreshing) {
    return (
      <SafeAreaView style={s.safe} edges={['top']}>
        <View style={s.header}>
          <Text style={s.pageTitle}>Account</Text>
        </View>
        <ProfileSkeleton />
      </SafeAreaView>
    );
  }

  if ((accountError || profileError) && !account && !profile) {
    return (
      <SafeAreaView style={s.safe} edges={['top']}>
        <View style={s.header}>
          <Text style={s.pageTitle}>Account</Text>
        </View>
        <QueryError onRetry={onRefresh} />
      </SafeAreaView>
    );
  }

  const handleSignOut = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);
  };

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.header}>
        <Text style={s.pageTitle}>Account</Text>
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={s.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.teal}
          />
        }
      >
        {/* Profile card */}
        <View style={s.profileCard}>
          <View style={s.profileRow}>
            {avatarUrl ? (
              <View style={s.avatarWrap}>
                <AvatarImage uri={avatarUrl} style={s.avatarWrap} />
              </View>
            ) : (
              <View style={[s.avatarWrap, { backgroundColor: avatarBg }]}>
                <Text style={[s.avatarTxt, { color: avatarFg }]}>{initial}</Text>
              </View>
            )}
            <View style={s.profileInfo}>
              <Text style={s.profileName}>{displayName}</Text>
              <Text style={s.profileEmail}>{user?.email ?? ''}</Text>
            </View>
          </View>
        </View>

        {/* Personal */}
        {canSwitchFamilyView ? (
          <View {...familySwitchTourAnchor} style={s.card}>
            <SettingsRow
              icon={<ArrowRightLeft size={20} color={colors.textMuted} />}
              label={
                isViewingAsChild ? 'Switch child account' : 'Switch to child account'
              }
              labelColor={colors.text}
              chevronColor={colors.textFaint}
              trailing={
                activeFamilySwitchOption ? (
                  <Text style={s.rowTrailingText} numberOfLines={1}>
                    {activeFamilySwitchOption.displayName?.trim() ||
                      activeFamilySwitchOption.label}
                  </Text>
                ) : undefined
              }
              onPress={() => setFamilySwitchOpen(true)}
            />
          </View>
        ) : null}

        {/* Personal */}
        <Text style={s.sectionLabel}>Personal</Text>
        <View {...profileTourAnchor} style={s.card}>
          <SettingsRow
            icon={<User size={20} color={colors.textMuted} />}
            label="Profile"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/profile' as never)}
          />
          <View style={s.divider} />
          <SettingsRow
            icon={<MapPin size={20} color={colors.textMuted} />}
            label="Location"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/location' as never)}
          />
        </View>

        {/* Account */}
        <Text style={s.sectionLabel}>Account</Text>
        <View style={s.card}>
          <SettingsRow
            icon={<Mail size={20} color={colors.textMuted} />}
            label="Contact & Security"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/account-info' as never)}
          />
          <View style={s.divider} />
          <SettingsRow
            icon={<Sun size={20} color={colors.textMuted} />}
            label="Preferences"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/preferences' as never)}
          />
          <View style={s.divider} />
          <SettingsRow
            icon={<Bell size={20} color={colors.textMuted} />}
            label="Notifications"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/notifications' as never)}
          />
          <View style={s.divider} />
          <SettingsRow
            icon={<Shield size={20} color={colors.textMuted} />}
            label="Privacy & Data"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/(app)/settings/privacy-data' as never)}
          />
          <>
            <View style={s.divider} />
            <SettingsRow
              icon={<History size={20} color={colors.textMuted} />}
              label="Your activity"
              labelColor={colors.text}
              chevronColor={colors.textFaint}
              onPress={() => router.push('/(app)/settings/activity' as never)}
            />
          </>
        </View>

        {/* Family — guardian only */}
        {isGuardian && (
          <>
            <Text style={s.sectionLabel}>Family</Text>
            <View
              {...familyTourAnchor}
              onLayout={(event) => {
                familySectionY.current = event.nativeEvent.layout.y;
                familyTourAnchor.onLayout();
              }}
              style={s.card}
            >
              <SettingsRow
                icon={<Users size={20} color={colors.textMuted} />}
                label="Family"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/(app)/settings/family' as never)}
              />
            </View>
          </>
        )}

        {/* Teaching — tutors, when the organization has booking on */}
        {showTeaching && (
          <>
            <Text style={s.sectionLabel}>Teaching</Text>
            <View style={s.card}>
              <SettingsRow
                icon={<CalendarPlus size={20} color={colors.textMuted} />}
                label="Availability, away times and rates"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/(app)/teaching' as never)}
              />
              <SettingsRow
                icon={<CreditCard size={20} color={colors.textMuted} />}
                label="Earnings"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/(app)/earnings' as never)}
              />
            </View>
          </>
        )}

        {/* Booking and Billing — guardians, when the organization has them */}
        {showBilling && (
          <>
            <Text style={s.sectionLabel}>Classes & billing</Text>
            <View style={s.card}>
              <SettingsRow
                icon={<CalendarPlus size={20} color={colors.textMuted} />}
                label="Book a class"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/(app)/billing/book' as never)}
              />
              <View style={s.divider} />
              <SettingsRow
                icon={<CreditCard size={20} color={colors.textMuted} />}
                label="Billing"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/(app)/billing' as never)}
              />
            </View>
          </>
        )}

        {/* Channels and support — Browse channels needs its add-on (ADR-042 §8) */}
        <Text style={s.sectionLabel}>
          {showBrowseChannels ? 'Channels & support' : 'Support'}
        </Text>
        <View style={s.card}>
          {showBrowseChannels ? (
            <>
              <SettingsRow
                icon={<Hash size={20} color={colors.textMuted} />}
                label="Browse channels"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => router.push('/channels-browse')}
              />
              <View style={s.divider} />
            </>
          ) : null}
          <SettingsRow
            icon={<LifeBuoy size={20} color={colors.textMuted} />}
            label="Support requests"
            labelColor={colors.text}
            chevronColor={colors.textFaint}
            onPress={() => router.push('/support')}
          />
        </View>

        {/* Help — one row; the guides live in a sheet. Label and card stay direct
            children of the list so the section spacing matches the rest. */}
        {tourReplays.length > 0 ? (
          <>
            <Text style={s.sectionLabel}>Help</Text>
            <View
              {...helpTourAnchor}
              onLayout={(event) => {
                helpSectionY.current = event.nativeEvent.layout.y;
                helpTourAnchor.onLayout();
              }}
              style={s.card}
            >
              <SettingsRow
                icon={<Compass size={20} color={colors.textMuted} />}
                label="Show me around the app"
                labelColor={colors.text}
                chevronColor={colors.textFaint}
                onPress={() => setGuidesOpen(true)}
              />
            </View>
          </>
        ) : null}

        {/* Sign out */}
        <View style={s.card}>
          <SettingsRow
            icon={<LogOut size={20} color={colors.red} />}
            label="Sign out"
            onPress={handleSignOut}
            hideChevron
            labelColor={colors.red}
          />
        </View>
        <View style={s.buildFooter}>
          <Text style={s.version}>
            {buildInfo.appName} v{buildInfo.version}
            {buildInfo.nativeBuildVersion ? ` (${buildInfo.nativeBuildVersion})` : ''}
          </Text>
          {buildFingerprint ? (
            <Text style={s.buildFingerprint}>{buildFingerprint}</Text>
          ) : null}
        </View>
      </ScrollView>
      <NativeSheet visible={familySwitchOpen} onClose={() => setFamilySwitchOpen(false)}>
        <ScrollView
          style={{ maxHeight: windowHeight * 0.78, flexGrow: 0 }}
          contentContainerStyle={[
            s.familySwitchSheetContent,
            {
              paddingBottom: FAMILY_SWITCH_BOTTOM_PADDING,
              paddingLeft: 20,
              paddingRight: 20,
            },
          ]}
        >
          <Card style={s.familySwitchCard}>
            <View style={s.familySwitchHeader}>
              <Text style={s.familySwitchTitle}>View as</Text>
              <Text style={s.familySwitchSubtitle}>
                Switch between your parent view and linked child accounts.
              </Text>
            </View>
            <View style={s.familySwitchList}>
              {familySwitchOptions.map((option) => {
                const optionTitle = option.displayName?.trim() || option.label;
                const optionSubtitle = option.isParentOption ? 'Parent' : 'Child';
                const isSwitching =
                  switchingProfileId ===
                  (option.isParentOption ? '__parent__' : option.profileId);
                const optionSeed = option.avatarSeed ?? option.profileId;
                const { bg: optionAvatarBg, fg: optionAvatarFg } = resolveAvatarColor(
                  option.themeKey ?? null,
                  optionSeed,
                );

                return (
                  <TouchableOpacity
                    key={option.profileId}
                    style={[
                      s.switchOption,
                      option.isActive ? s.switchOptionActive : null,
                    ]}
                    disabled={option.isActive || Boolean(switchingProfileId)}
                    onPress={() =>
                      void handleFamilySwitch(
                        option.isParentOption ? null : option.profileId,
                      )
                    }
                    activeOpacity={0.85}
                  >
                    <View
                      style={[
                        s.familySwitchAvatar,
                        {
                          backgroundColor: option.avatarUrl
                            ? 'transparent'
                            : optionAvatarBg,
                        },
                      ]}
                    >
                      {option.avatarUrl ? (
                        <AvatarImage
                          uri={option.avatarUrl}
                          style={{ width: 36, height: 36 }}
                        />
                      ) : (
                        <Text
                          style={[s.familySwitchAvatarText, { color: optionAvatarFg }]}
                        >
                          {getInitials(optionTitle)}
                        </Text>
                      )}
                    </View>
                    <View style={s.switchOptionText}>
                      <Text numberOfLines={1} style={s.switchOptionLabel}>
                        {optionTitle}
                      </Text>
                      <Text numberOfLines={1} style={s.switchOptionSubtext}>
                        {isSwitching ? 'Switching...' : optionSubtitle}
                      </Text>
                    </View>
                    {option.isActive ? <Check size={18} color={colors.teal} /> : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>
        </ScrollView>
      </NativeSheet>
      <NativeSheet
        visible={guidesOpen}
        onClose={() => setGuidesOpen(false)}
        onDidDismiss={() => {
          const run = pendingGuide.current;
          pendingGuide.current = null;
          run?.();
        }}
      >
        <View style={s.guideSheet}>
          <Text accessibilityRole="header" style={s.guideTitle}>
            Show me around
          </Text>
          <Text style={s.guideSubtitle}>
            Pick a part of the app for a quick guided tour.
          </Text>
          <View style={s.card}>
            {tourReplays.map((option, index) => {
              const Icon = TOUR_REPLAY_ICONS[option.kind];
              return (
                <React.Fragment key={option.kind}>
                  {index > 0 ? <View style={s.divider} /> : null}
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`${option.label}. ${option.description}`}
                    activeOpacity={0.7}
                    style={s.guideRow}
                    onPress={() => {
                      pendingGuide.current = option.run;
                      setGuidesOpen(false);
                    }}
                  >
                    <Icon size={20} color={colors.textMuted} />
                    <View style={s.guideText}>
                      <Text style={s.guideLabel}>{option.label}</Text>
                      <Text style={s.guideDescription}>{option.description}</Text>
                    </View>
                    <ChevronRight size={18} color={colors.textFaint} />
                  </TouchableOpacity>
                </React.Fragment>
              );
            })}
          </View>
        </View>
      </NativeSheet>
    </SafeAreaView>
  );
}
