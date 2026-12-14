'use client';

import * as React from 'react';
import { AppLink } from '@iconicedu/ui-web/providers/app-link';
import {
  ArrowRightLeft,
  Bell,
  Building2,
  Calendar,
  Check,
  ChefHat,
  ChevronDown,
  CalendarPlus,
  ClipboardList,
  CreditCard,
  Earth,
  Home,
  Languages,
  LifeBuoy,
  MoreHorizontal,
  Search,
  Send,
  Sparkle,
  SquarePi,
  UserPlus,
  Loader2,
} from 'lucide-react';

import { ClassRequestAction } from '../class-request/class-request-action';
import { NavLearningSpaces } from '@iconicedu/ui-web/components/sidebar/nav-learning-spaces';
import { NavUser } from '@iconicedu/ui-web/components/sidebar/nav-user';
import { AvatarWithStatus } from '@iconicedu/ui-web/components/shared/avatar-with-status';
import type {
  ProfileAvatarInput,
  ProfileAvatarRemoveInput,
  ProfileSaveInput,
} from '@iconicedu/ui-web/components/sidebar/user-settings/profile-tab';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from '@iconicedu/ui-web/ui/sidebar';
import { Button } from '@iconicedu/ui-web/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@iconicedu/ui-web/ui/dropdown-menu';
import { NavMain } from '@iconicedu/ui-web/components/sidebar/nav-main';
import { NavDirectMessages } from '@iconicedu/ui-web/components/sidebar/nav-direct-messages';
import { NavSupervisedDirectMessages } from '@iconicedu/ui-web/components/sidebar/nav-supervised-direct-messages';
import { NavAdmin } from '@iconicedu/ui-web/components/sidebar/nav-admin';
import { NavChannels } from '@iconicedu/ui-web/components/sidebar/nav-channels';
import { ClassroomSearch } from '@iconicedu/ui-web/components/sidebar/classroom-search';
import { DirectMessageSearch } from '@iconicedu/ui-web/components/sidebar/direct-message-search';
import {
  WorkspaceMenu,
  type WorkspaceNavigation,
} from '@iconicedu/ui-web/components/sidebar/workspace-menu';
import type { AdminMenuSection } from '@iconicedu/shared-types';
import { Empty } from '@iconicedu/ui-web/ui/empty';
import { EmptyContent } from '@iconicedu/ui-web/ui/empty';
import { ThemedIconBadge } from '@iconicedu/ui-web/components/shared/themed-icon';
import { getLearningSpaceIcon } from '@iconicedu/ui-web/lib/icons';
import { Badge } from '@iconicedu/ui-web/ui/badge';
import type {
  ChildProfileSaveInput,
  ChannelVM,
  ChildProfileVM,
  EducatorAvailabilityInput,
  EducatorProfileSaveInput,
  FamilyLinkInviteRole,
  FamilyLinkInviteVM,
  LearningSpaceVM,
  SidebarLeftDataVM,
  SidebarNavItem,
  StaffProfileSaveInput,
  ThemeKey,
  UserOnboardingStatusVM,
  UserProfileVM,
} from '@iconicedu/shared-types';
import { getProfileDisplayName } from '@iconicedu/ui-web/lib/display-name';
import {
  getLearningSpaceItemUnreadCountForUser,
  getLearningSpaceUnreadCount,
} from '@iconicedu/ui-web/components/sidebar/sidebar-unread';
import { useDraftChannelIds } from '@iconicedu/ui-web/components/sidebar/use-draft-channel-ids';

const ICONS = {
  home: Home,
  'class-schedule': Calendar,
  notifications: Bell,
  languages: Languages,
  'chef-hat': ChefHat,
  earth: Earth,
  'square-pi': SquarePi,
  'life-buoy': LifeBuoy,
  send: Send,
  assessments: ClipboardList,
  billing: CreditCard,
  book: CalendarPlus,
} as const;

function resolveDashboardBasePath(activePath?: string | null): string {
  const firstSegment = activePath?.split('/').filter(Boolean)[0];
  if (!firstSegment) {
    return '/';
  }
  return `/${firstSegment}`;
}

function normalizeDashboardUrl(url: string, dashboardBasePath: string): string {
  if (url === '/dashboard') {
    return dashboardBasePath;
  }
  if (url.startsWith('/dashboard/')) {
    return `${dashboardBasePath}${url.slice('/dashboard'.length)}`;
  }
  return url;
}

function resolveAlertChannelLabel(
  channel: ChannelVM,
  currentUserAccountId: string,
): string {
  if (channel.basics.kind !== 'dm' && channel.basics.kind !== 'group_dm') {
    return channel.basics.topic;
  }

  const participantNames = channel.collections.participants
    .filter(
      (participant: UserProfileVM) => participant.ids.accountId !== currentUserAccountId,
    )
    .map((participant: UserProfileVM) =>
      getProfileDisplayName(participant.profile, 'User'),
    )
    .filter((name: string) => Boolean(name));

  if (participantNames.length === 0) {
    return channel.basics.topic;
  }

  if (channel.basics.kind === 'dm') {
    return `Direct messages with ${participantNames[0]}`;
  }

  if (participantNames.length === 1) {
    return `Direct messages with ${participantNames[0]}`;
  }

  if (participantNames.length === 2) {
    return `Direct messages with ${participantNames[0]}, ${participantNames[1]}`;
  }

  return `Direct messages with ${participantNames[0]}, ${participantNames[1]} and ${
    participantNames.length - 2
  } others`;
}

function resolveParticipantDisplayName(participant: UserProfileVM): string | null {
  const displayName = getProfileDisplayName(participant.profile, '').trim();
  if (!displayName) {
    return null;
  }

  return displayName;
}

function getTutorLearningSpaceSubtitle(space: LearningSpaceVM): string {
  const spaceParticipants = Array.isArray(space.participants) ? space.participants : [];
  const channelParticipants = Array.isArray(
    space.channels.primaryChannel.collections.participants,
  )
    ? space.channels.primaryChannel.collections.participants
    : [];

  const childParticipants = [...spaceParticipants, ...channelParticipants]
    .filter((participant) => participant?.kind === 'child')
    .filter(
      (participant, index, array) =>
        array.findIndex(
          (candidate) =>
            candidate.ids?.id === participant.ids?.id ||
            candidate.ids?.accountId === participant.ids?.accountId,
        ) === index,
    );
  const childDisplayNames = childParticipants
    .map((participant) => resolveParticipantDisplayName(participant))
    .filter((name): name is string => Boolean(name));

  if (childDisplayNames.length === 0) {
    return space.basics.subject ?? 'General';
  }

  if (childDisplayNames.length === 1) {
    return `For ${childDisplayNames[0]}`;
  }

  return `For ${childDisplayNames[0]} and ${childDisplayNames.length - 1} more`;
}

function matchesActivePersonaParticipant(
  participant: UserProfileVM,
  activeProfile: Pick<UserProfileVM, 'ids' | 'kind'>,
): boolean {
  if (participant.ids.id === activeProfile.ids.id) {
    return true;
  }

  return (
    participant.ids.accountId === activeProfile.ids.accountId &&
    participant.kind === activeProfile.kind
  );
}

function resolveFamilyPersonaOptionLabel(persona: {
  kind: UserProfileVM['kind'];
  label: string;
  displayName?: string | null;
}): string {
  const displayName = persona.displayName?.trim();
  if (displayName) {
    return displayName;
  }

  const roleLabel = persona.kind === 'guardian' ? 'Parent' : 'Student';
  const label = persona.label?.trim();
  return label || roleLabel;
}

function resolveFamilyPersonaOptionSubtitle(persona: {
  kind: UserProfileVM['kind'];
  email?: string | null;
}): string {
  const email = persona.email?.trim();
  if (email) {
    return email;
  }
  return persona.kind === 'guardian' ? 'Parent account' : 'Student profile';
}

export function SidebarLeft({
  data,
  subjectOptions,
  activePath,
  onLogout,
  onboardingStatus,
  onOnboardingComplete,
  onProfileSave,
  onChildProfileSave,
  onAccountUpdate,
  onPrefsSave,
  onPreferredCurrencySave,
  onLocationSave,
  onAvatarUpload,
  onAvatarRemove,
  onNotificationPreferenceSave,
  onNotificationPreferenceScopeDelete,
  onFamilyInviteCreate,
  onFamilyInviteRemove,
  onChildThemeSave,
  onChildProfileCreate,
  onFamilyMemberRemove,
  onEducatorProfileSave,
  onEducatorAvailabilitySave,
  educatorRatesContent,
  onStaffProfileSave,
  onStatusOverrideSave,
  onPersonaSwitch,
  onFamilyViewSwitch,
  onPersonaAdd,
  isPersonaSwitchEnabled,
  isPersonaAddEnabled,
  adminSections,
  workspace,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  data: SidebarLeftDataVM;
  subjectOptions?: string[];
  activePath?: string | null;
  /** Gates the "Draft" label on DM/classroom rows with a saved composer draft. Default off. */
  onLogout?: () => Promise<void> | void;
  onboardingStatus?: UserOnboardingStatusVM | null;
  onProfileSave?: (input: ProfileSaveInput) => Promise<void> | void;
  onChildProfileSave?: (input: ChildProfileSaveInput) => Promise<void> | void;
  onAccountUpdate?: (input: {
    accountId: string;
    orgId: string;
    phoneE164?: string | null;
    whatsappE164?: string | null;
    phoneVerified?: boolean;
    whatsappVerified?: boolean;
    preferredContactChannels?: string[] | null;
  }) => Promise<void> | void;
  onPrefsSave?: (input: {
    profileId: string;
    orgId: string;
    timezone?: string;
    locale?: string | null;
    languagesSpoken?: string[] | null;
    themeKey?: string | null;
  }) => Promise<void> | void;
  onPreferredCurrencySave?: (input: {
    profileId: string;
    orgId: string;
    currency: string | null;
  }) => Promise<void> | void;
  onChildThemeSave?: (input: {
    profileId: string;
    orgId: string;
    themeKey: ThemeKey;
  }) => Promise<void> | void;
  onChildProfileCreate?: (input: {
    orgId: string;
    displayName: string;
    firstName: string;
    lastName: string;
    gradeLevel: string;
    birthYear: number;
    timezone?: string | null;
    city?: string | null;
    region?: string | null;
    countryCode?: string | null;
    countryName?: string | null;
    postalCode?: string | null;
  }) => Promise<ChildProfileVM> | void;
  onLocationSave?: (input: {
    profileId: string;
    orgId: string;
    city: string;
    region: string;
    postalCode: string;
    countryCode?: string | null;
    countryName?: string | null;
  }) => Promise<void> | void;
  onAvatarUpload?: (input: ProfileAvatarInput) => Promise<void> | void;
  onAvatarRemove?: (input: ProfileAvatarRemoveInput) => Promise<void> | void;
  onNotificationPreferenceSave?: (input: {
    profileId: string;
    orgId: string;
    prefKey: string;
    channels: string[];
    muted?: boolean | null;
    scopeKind?: 'channel' | 'learning_space';
    scopeId?: string;
  }) => Promise<void> | void;
  onNotificationPreferenceScopeDelete?: (input: {
    profileId: string;
    orgId: string;
    prefKey: string;
    scopeKind: 'channel' | 'learning_space';
    scopeId: string;
  }) => Promise<void> | void;
  onFamilyInviteCreate?: (input: {
    invitedRole: FamilyLinkInviteRole;
    invitedEmail: string;
    targetAccountId?: string;
  }) => Promise<FamilyLinkInviteVM> | void;
  onFamilyInviteRemove?: (input: { inviteId: string }) => Promise<void> | void;
  onFamilyMemberRemove?: (input: { childAccountId: string }) => Promise<void> | void;
  onEducatorProfileSave?: (input: EducatorProfileSaveInput) => Promise<void> | void;
  onEducatorAvailabilitySave?: (input: EducatorAvailabilityInput) => Promise<void> | void;
  educatorRatesContent?: React.ReactNode;
  adminSections?: AdminMenuSection[] | null;
  /** Settings for the menu under the logo, and the message and classroom searches. */
  workspace?: WorkspaceNavigation;
  onStaffProfileSave?: (input: StaffProfileSaveInput) => Promise<void> | void;
  onStatusOverrideSave?: (input: {
    status?: 'online' | 'away' | 'offline';
    stateText?: string | null;
    stateEmoji?: string | null;
    stateExpiresAt?: string | null;
    clearState?: boolean;
  }) => Promise<void> | void;
  onPersonaSwitch?: (input: { profileId: string }) => Promise<void> | void;
  onFamilyViewSwitch?: (input: { childProfileId: string | null }) => Promise<void> | void;
  onPersonaAdd?: (input: {
    kind: 'educator' | 'guardian' | 'child' | 'staff';
  }) => Promise<void> | void;
  isPersonaSwitchEnabled?: boolean;
  isPersonaAddEnabled?: boolean;
  onOnboardingComplete?: () => boolean | void;
}) {
  const dashboardBasePath = React.useMemo(
    () => resolveDashboardBasePath(activePath),
    [activePath],
  );
  const userProfile = data.user.profile;
  const navMain: SidebarNavItem[] = data.navigation.navMain
    .filter((item) => item.title !== 'Class Requests' || userProfile.kind === 'guardian')
    .map((item) => ({
      ...item,
      url: normalizeDashboardUrl(item.url, dashboardBasePath),
      icon: ICONS[item.icon],
      isActive:
        normalizeDashboardUrl(item.url, dashboardBasePath) === dashboardBasePath
          ? activePath === dashboardBasePath
          : (activePath?.startsWith(normalizeDashboardUrl(item.url, dashboardBasePath)) ??
            false),
    }));
  const channels = React.useMemo<ChannelVM[]>(
    () => data.collections.channels ?? [],
    [data.collections.channels],
  );
  const normalizedAdminSections = React.useMemo(
    () =>
      (adminSections ?? []).map((section) => ({
        ...section,
        url: normalizeDashboardUrl(section.url, dashboardBasePath),
        activePaths: section.activePaths?.map((path) =>
          normalizeDashboardUrl(path, dashboardBasePath),
        ),
      })),
    [adminSections, dashboardBasePath],
  );
  const children = React.useMemo<ChildProfileVM[]>(
    () => (userProfile.kind === 'guardian' ? (userProfile.children?.items ?? []) : []),
    [userProfile],
  );
  const learningSpacesByChild: Array<{
    child: ChildProfileVM;
    learningSpaces: LearningSpaceVM[];
  }> = children.map((child) => ({
    child,
    learningSpaces: data.collections.learningSpaces.filter((space) =>
      space.channels.primaryChannel.collections.participants.some(
        (participant: UserProfileVM) =>
          participant.ids.accountId === child.ids.accountId ||
          participant.ids.id === child.ids.id,
      ),
    ),
  }));
  const educatorLearningSpaces =
    userProfile.kind === 'educator'
      ? data.collections.learningSpaces.filter((space) =>
          space.channels.primaryChannel.collections.participants.some(
            (participant: UserProfileVM) =>
              matchesActivePersonaParticipant(participant, {
                ids: userProfile.ids,
                kind: 'educator',
              }),
          ),
        )
      : [];
  const studentLearningSpaces =
    userProfile.kind === 'child'
      ? data.collections.learningSpaces.filter((space) =>
          space.channels.primaryChannel.collections.participants.some(
            (participant: UserProfileVM) =>
              matchesActivePersonaParticipant(participant, {
                ids: userProfile.ids,
                kind: 'child',
              }),
          ),
        )
      : [];
  // Staff can open every classroom, so list only their own and search for the rest.
  const staffLearningSpaces =
    userProfile.kind === 'staff'
      ? data.collections.learningSpaces.filter((space) =>
          space.channels.primaryChannel.collections.participants.some(
            (participant: UserProfileVM) =>
              participant.ids.accountId === userProfile.ids.accountId,
          ),
        )
      : [];
  const canFindClassrooms = Boolean(workspace?.canFindClassrooms);
  const shouldShowLearningSpaces =
    staffLearningSpaces.length > 0 ||
    canFindClassrooms ||
    userProfile.kind === 'guardian' ||
    (userProfile.kind === 'educator' && educatorLearningSpaces.length > 0) ||
    userProfile.kind === 'child';
  const flatLearningSpaces =
    userProfile.kind === 'educator'
      ? educatorLearningSpaces
      : userProfile.kind === 'staff'
        ? staffLearningSpaces
        : studentLearningSpaces;
  const visibleLearningSpaces =
    userProfile.kind === 'guardian'
      ? learningSpacesByChild.flatMap((entry) => entry.learningSpaces)
      : flatLearningSpaces;
  const shouldShowLearningSpacesLabel =
    userProfile.kind === 'guardian' ||
    userProfile.kind === 'educator' ||
    userProfile.kind === 'staff' ||
    (userProfile.kind === 'child' && studentLearningSpaces.length > 0);
  const currentUserRef = {
    accountId: data.user.profile.ids.accountId,
    profileId: data.user.profile.ids.id,
  };
  const orgSlug = dashboardBasePath.replace(/^\//, '') || '';
  const canRequestClasses =
    userProfile.kind === 'guardian' || userProfile.kind === 'child';
  const requestRole =
    userProfile.kind === 'guardian'
      ? 'parents'
      : userProfile.kind === 'child'
        ? 'students'
        : 'other';
  const requestableStudents =
    userProfile.kind === 'guardian'
      ? children.map((child) => ({
          profileId: child.ids.id,
          displayName: getProfileDisplayName(child.profile),
        }))
      : userProfile.kind === 'child'
        ? [
            {
              profileId: userProfile.ids.id,
              displayName: getProfileDisplayName(userProfile.profile),
            },
          ]
        : [];
  const openFamilySettings = React.useCallback(() => {
    window.dispatchEvent(
      new CustomEvent('iconicedu:open-user-settings', {
        detail: { tab: 'family' },
      }),
    );
  }, []);
  const ownDirectMessages =
    userProfile.kind === 'guardian'
      ? data.collections.directMessages.filter((dm) =>
          dm.collections.participants.some(
            (participant: UserProfileVM) =>
              participant.ids.accountId === userProfile.ids.accountId,
          ),
        )
      : data.collections.directMessages;
  const draftIndicatorChannels = React.useMemo(
    () => [
      ...ownDirectMessages.map((dm) => ({ id: dm.ids.id, orgId: dm.ids.orgId })),
      ...visibleLearningSpaces.map((space) => ({
        id: space.channels.primaryChannel.ids.id,
        orgId: space.channels.primaryChannel.ids.orgId,
      })),
      ...channels.map((channel) => ({ id: channel.ids.id, orgId: channel.ids.orgId })),
    ],
    [channels, ownDirectMessages, visibleLearningSpaces],
  );
  const draftChannelIds = useDraftChannelIds({
    enabled: true,
    accountId: userProfile.ids.accountId,
    profileId: userProfile.ids.id,
    channels: draftIndicatorChannels,
  });
  const supervisedDirectMessagesByChild = React.useMemo(
    () =>
      userProfile.kind === 'guardian'
        ? children
            .map((child) => ({
              child,
              dms: data.collections.directMessages.filter((dm) => {
                const hasChild = dm.collections.participants.some(
                  (participant: UserProfileVM) =>
                    participant.ids.accountId === child.ids.accountId,
                );
                const hasGuardian = dm.collections.participants.some(
                  (participant: UserProfileVM) =>
                    participant.ids.accountId === userProfile.ids.accountId,
                );
                return hasChild && !hasGuardian;
              }),
            }))
            .filter(({ dms }) => dms.length > 0)
        : [],
    [children, data.collections.directMessages, userProfile],
  );
  const alertChannels: ChannelVM[] = React.useMemo(
    () => data.collections.alertChannels ?? data.collections.directMessages,
    [data.collections.alertChannels, data.collections.directMessages],
  );
  const hasDirectMessages = ownDirectMessages.length > 0;
  const hasSupervisedDirectMessages = supervisedDirectMessagesByChild.length > 0;
  const totalLearningSpacesUnread = getLearningSpaceUnreadCount(
    visibleLearningSpaces,
    currentUserRef,
  );
  const [guardianLearningSpaceOpenState, setGuardianLearningSpaceOpenState] =
    React.useState<Record<string, boolean>>({});
  const [guardianSupervisedDmOpenState, setGuardianSupervisedDmOpenState] =
    React.useState<Record<string, boolean>>({});
  const guardianLearningSpaceChildAccountIds = React.useMemo(
    () => children.map((child) => child.ids.accountId),
    [children],
  );
  const guardianLearningSpaceChildAccountIdsKey = React.useMemo(
    () => guardianLearningSpaceChildAccountIds.join('|'),
    [guardianLearningSpaceChildAccountIds],
  );
  const guardianSupervisedChildAccountIds = React.useMemo(
    () => supervisedDirectMessagesByChild.map(({ child }) => child.ids.accountId),
    [supervisedDirectMessagesByChild],
  );
  const guardianSupervisedChildAccountIdsKey = React.useMemo(
    () => guardianSupervisedChildAccountIds.join('|'),
    [guardianSupervisedChildAccountIds],
  );

  React.useEffect(() => {
    if (userProfile.kind !== 'guardian') {
      return;
    }
    setGuardianLearningSpaceOpenState((prev) => {
      const next: Record<string, boolean> = {};
      guardianLearningSpaceChildAccountIds.forEach((accountId) => {
        next[accountId] = prev[accountId] ?? true;
      });
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((key) => prev[key] === next[key])
      ) {
        return prev;
      }
      return next;
    });
  }, [
    userProfile.kind,
    guardianLearningSpaceChildAccountIds,
    guardianLearningSpaceChildAccountIdsKey,
  ]);

  React.useEffect(() => {
    if (userProfile.kind !== 'guardian') {
      return;
    }
    setGuardianSupervisedDmOpenState((prev) => {
      const next: Record<string, boolean> = {};
      guardianSupervisedChildAccountIds.forEach((accountId) => {
        next[accountId] = prev[accountId] ?? true;
      });
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((key) => prev[key] === next[key])
      ) {
        return prev;
      }
      return next;
    });
  }, [
    userProfile.kind,
    guardianSupervisedChildAccountIds,
    guardianSupervisedChildAccountIdsKey,
  ]);

  const activeLearningSpaceId = React.useMemo(() => {
    if (!activePath) return null;
    const pathSegments = activePath.split('/').filter(Boolean);
    if (pathSegments[1] === 's') {
      return pathSegments[2] ?? null;
    }
    return null;
  }, [activePath]);
  const activeDirectMessageId = React.useMemo(() => {
    if (!activePath) return null;
    const pathSegments = activePath.split('/').filter(Boolean);
    if (pathSegments[1] === 'dm') {
      return pathSegments[2] ?? null;
    }
    return null;
  }, [activePath]);
  const activeChannelId = React.useMemo(() => {
    const pathSegments = activePath?.split('/').filter(Boolean) ?? [];
    return pathSegments[1] === 'c' ? (pathSegments[2] ?? null) : null;
  }, [activePath]);
  const { isMobile, setOpenMobile } = useSidebar();
  const [openSearch, setOpenSearch] = React.useState<'messages' | 'classrooms' | null>(
    null,
  );
  const openFromSearch = (href: string) => {
    setOpenMobile(false);
    workspace?.open(href);
  };
  React.useEffect(() => {
    if (!onboardingStatus?.currentStep) {
      return;
    }

    const shouldOpenMobileSidebar =
      typeof window === 'undefined'
        ? isMobile
        : window.matchMedia('(max-width: 767px)').matches;

    if (shouldOpenMobileSidebar) {
      setOpenMobile(true);
    }
  }, [isMobile, onboardingStatus?.currentStep, setOpenMobile]);
  type FamilySwitchOptionLike = {
    profileId: string;
    kind: UserProfileVM['kind'];
    label: string;
    displayName?: string | null;
    isActive: boolean;
    isParentOption?: boolean;
  };
  const familySwitchOptionsRaw =
    (
      data.user as SidebarLeftDataVM['user'] & {
        familySwitchOptions?: FamilySwitchOptionLike[] | null;
      }
    ).familySwitchOptions ?? data.user.availablePersonas;
  const familySwitchOptions = React.useMemo(
    () =>
      (familySwitchOptionsRaw ?? []).filter(
        (option): option is FamilySwitchOptionLike & { kind: 'guardian' | 'child' } =>
          option.kind === 'guardian' || option.kind === 'child',
      ),
    [familySwitchOptionsRaw],
  );
  const normalizedFamilySwitchOptions = React.useMemo(
    () =>
      familySwitchOptions.map((option) => ({
        ...option,
        isParentOption:
          'isParentOption' in option ? option.isParentOption : option.kind === 'guardian',
      })),
    [familySwitchOptions],
  );
  const [isSwitchingClassroomPersona, setIsSwitchingClassroomPersona] =
    React.useState(false);
  const [switchingClassroomProfileId, setSwitchingClassroomProfileId] = React.useState<
    string | null
  >(null);
  const shouldShowClassroomPersonaSwitcher =
    Boolean(isPersonaSwitchEnabled) &&
    Boolean(onFamilyViewSwitch ?? onPersonaSwitch) &&
    (userProfile.kind === 'guardian' || userProfile.kind === 'child') &&
    normalizedFamilySwitchOptions.some((option) => !option.isActive);
  const activeFamilyPersona =
    normalizedFamilySwitchOptions.find((option) => option.isActive) ?? null;
  const activeFamilyPersonaLabel = activeFamilyPersona
    ? resolveFamilyPersonaOptionLabel(activeFamilyPersona)
    : userProfile.kind === 'guardian'
      ? 'Parent'
      : 'Student';
  const organizations = data.organizations ?? [];
  const currentOrganization =
    organizations.find((org) => org.isCurrent) ?? organizations[0] ?? null;

  return (
    <Sidebar variant="inset" {...props} collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <WorkspaceMenu
              groups={workspace?.settingsGroups ?? []}
              activePath={activePath}
            />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      {organizations.length > 1 && currentOrganization ? (
        <>
          <SidebarSeparator className="mx-2" />
          <SidebarGroup className="pt-1 pb-0 group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel className="px-2 py-1 text-[10px] uppercase tracking-wide">
              Organization
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className="hover:bg-sidebar-accent/60 mt-1 h-9 w-full justify-between rounded-lg px-2.5"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Building2 className="size-4 shrink-0" />
                      <span className="truncate text-sm">{currentOrganization.name}</span>
                    </span>
                    <ChevronDown className="text-muted-foreground size-4 shrink-0" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side={isMobile ? 'bottom' : 'right'}>
                  {organizations.map((org) => (
                    <DropdownMenuItem
                      key={org.id}
                      onSelect={() => {
                        if (org.isCurrent || typeof window === 'undefined') {
                          return;
                        }
                        window.location.assign(org.url);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Building2 className="text-muted-foreground size-4 shrink-0" />
                        <span className="truncate">{org.name}</span>
                      </span>
                      {org.isCurrent ? <Check className="ml-auto size-4" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarSeparator className="mx-2 mt-2 group-data-[collapsible=icon]:hidden" />
        </>
      ) : null}
      <SidebarContent>
        <NavMain items={navMain} />
        {userProfile.kind === 'staff' && (adminSections?.length ?? 0) > 0 ? (
          <>
            <SidebarSeparator className="mx-2" />
            <NavAdmin
              className="mt-1 space-y-1"
              sections={normalizedAdminSections}
              activePath={activePath ?? undefined}
            />
          </>
        ) : null}
        {shouldShowLearningSpaces ? (
          <>
            <SidebarSeparator className="mx-2 group-data-[collapsible=icon]:hidden" />
            {shouldShowClassroomPersonaSwitcher ? (
              <SidebarGroup className="py-0 group-data-[collapsible=icon]:hidden">
                <SidebarGroupContent>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        className="hover:bg-sidebar-accent/60 h-8 w-full justify-between rounded-lg px-2.5 text-xs"
                        aria-label="Switch classroom profile"
                        disabled={isSwitchingClassroomPersona}
                      >
                        <span className="text-muted-foreground inline-flex items-center gap-1.5">
                          <ArrowRightLeft className="size-3.5 shrink-0" />
                          <span>View as</span>
                        </span>
                        <span className="ml-2 truncate">{activeFamilyPersonaLabel}</span>
                        <ChevronDown className="text-muted-foreground ml-auto size-3.5 shrink-0" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      className="w-(--radix-dropdown-menu-trigger-width) min-w-64"
                      side="bottom"
                      align="start"
                    >
                      {normalizedFamilySwitchOptions.map((option) => {
                        const matchedGuardianChild =
                          userProfile.kind === 'guardian'
                            ? children.find((child) => child.ids.id === option.profileId)
                            : null;
                        const matchedProfile =
                          option.profileId === userProfile.ids.id
                            ? userProfile
                            : matchedGuardianChild;
                        const optionLabel =
                          resolveFamilyPersonaOptionLabel(option) ||
                          getProfileDisplayName(matchedProfile?.profile, option.label);
                        const optionSubtitle = resolveFamilyPersonaOptionSubtitle({
                          kind: option.kind,
                          email: matchedProfile?.profile?.email,
                        });
                        const optionAvatarUrl = matchedProfile?.profile?.avatar?.url;
                        const optionThemeKey = matchedProfile?.ui?.themeKey ?? null;
                        const isPending =
                          isSwitchingClassroomPersona &&
                          switchingClassroomProfileId === option.profileId;

                        return (
                          <DropdownMenuItem
                            key={option.profileId}
                            className="px-1 py-1 data-[highlighted]:bg-transparent data-[highlighted]:text-inherit"
                            disabled={option.isActive || isSwitchingClassroomPersona}
                            onSelect={async () => {
                              if (option.isActive) {
                                return;
                              }
                              setIsSwitchingClassroomPersona(true);
                              setSwitchingClassroomProfileId(option.profileId);
                              try {
                                if (onFamilyViewSwitch) {
                                  await onFamilyViewSwitch({
                                    childProfileId: option.isParentOption
                                      ? null
                                      : option.profileId,
                                  });
                                  return;
                                }
                                if (onPersonaSwitch) {
                                  await onPersonaSwitch({ profileId: option.profileId });
                                }
                              } finally {
                                setIsSwitchingClassroomPersona(false);
                                setSwitchingClassroomProfileId(null);
                              }
                            }}
                          >
                            {isPending ? (
                              <>
                                <Loader2 className="animate-spin text-muted-foreground" />
                                <span>Switching profile...</span>
                              </>
                            ) : (
                              <span className="flex w-full items-center gap-3 rounded-lg border px-3 py-2.5">
                                <AvatarWithStatus
                                  accountId={matchedProfile?.ids.accountId ?? null}
                                  profileId={option.profileId}
                                  name={optionLabel}
                                  avatar={{
                                    source: optionAvatarUrl ? 'upload' : 'seed',
                                    url: optionAvatarUrl ?? null,
                                    seed: optionAvatarUrl ? null : optionLabel,
                                  }}
                                  themeKey={optionThemeKey ?? null}
                                  showStatus={false}
                                  sizeClassName="size-10"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-medium text-foreground">
                                    {optionLabel}
                                  </span>
                                  <span className="text-muted-foreground block truncate text-xs">
                                    {optionSubtitle}
                                  </span>
                                </span>
                                <span
                                  className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
                                    option.isActive
                                      ? 'border-primary'
                                      : 'border-muted-foreground/40 group-data-[highlighted]/dropdown-menu-item:border-primary'
                                  }`}
                                  aria-hidden
                                >
                                  <span
                                    className={`bg-primary size-2.5 rounded-full ${
                                      option.isActive
                                        ? 'opacity-100'
                                        : 'opacity-0 group-data-[highlighted]/dropdown-menu-item:opacity-100'
                                    }`}
                                  />
                                </span>
                              </span>
                            )}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ) : null}
            <SidebarGroup className="pb-0">
              {shouldShowLearningSpacesLabel ? (
                <SidebarGroupLabel asChild className="uppercase">
                  <span className="inline-flex items-center gap-2">
                    <span>Classrooms</span>
                    {totalLearningSpacesUnread > 0 ? (
                      <Badge className="h-4 px-1.5 text-[10px] bg-destructive text-white">
                        {totalLearningSpacesUnread}
                      </Badge>
                    ) : null}
                  </span>
                </SidebarGroupLabel>
              ) : null}
              {canFindClassrooms ? (
                <SidebarGroupAction
                  title="Find a classroom"
                  onClick={() => setOpenSearch('classrooms')}
                >
                  <Search />
                  <span className="sr-only">Find a classroom</span>
                </SidebarGroupAction>
              ) : null}
              {userProfile.kind === 'guardian' ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SidebarGroupAction title="Class actions">
                      <MoreHorizontal />
                      <span className="sr-only">Class actions</span>
                    </SidebarGroupAction>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="w-56"
                    side={isMobile ? 'bottom' : 'right'}
                    align={isMobile ? 'end' : 'start'}
                  >
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        openFamilySettings();
                      }}
                    >
                      <UserPlus className="text-muted-foreground" />
                      <span>Add child</span>
                    </DropdownMenuItem>
                    <ClassRequestAction
                      orgSlug={orgSlug}
                      fallbackHref={`${dashboardBasePath}/s`}
                      canRequestClasses={canRequestClasses}
                      requestRole={requestRole}
                      requestableStudents={requestableStudents}
                      subjectOptions={subjectOptions}
                      renderTrigger={({ canRequestClasses, fallbackHref, openDialog }) =>
                        canRequestClasses ? (
                          <DropdownMenuItem
                            onSelect={(event) => {
                              event.preventDefault();
                              openDialog();
                            }}
                          >
                            <Sparkle className="text-muted-foreground" />
                            <span>Explore Classes</span>
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            onSelect={() => {
                              if (typeof window !== 'undefined') {
                                window.location.assign(fallbackHref);
                              }
                            }}
                          >
                            <Sparkle className="text-muted-foreground" />
                            <span>Explore Classes</span>
                          </DropdownMenuItem>
                        )
                      }
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              <SidebarGroupContent />
            </SidebarGroup>
            {userProfile.kind === 'guardian' ? (
              learningSpacesByChild.length === 0 ? (
                <SidebarGroup className="group-data-[collapsible=icon]:hidden">
                  <SidebarGroupContent>
                    <Empty>
                      <EmptyContent>
                        <div className="flex">
                          <Button size="lg">
                            <UserPlus /> Add a Child
                          </Button>
                        </div>
                      </EmptyContent>
                    </Empty>
                  </SidebarGroupContent>
                </SidebarGroup>
              ) : (
                learningSpacesByChild.map(({ child, learningSpaces }) => {
                  return (
                    <NavLearningSpaces
                      key={child.ids.accountId}
                      title={getProfileDisplayName(child.profile)}
                      participant={child}
                      learningSpaces={learningSpaces}
                      isOpen={guardianLearningSpaceOpenState[child.ids.accountId] ?? true}
                      onOpenChange={(open) =>
                        setGuardianLearningSpaceOpenState((prev) => ({
                          ...prev,
                          [child.ids.accountId]: open,
                        }))
                      }
                      activeChannelId={activeLearningSpaceId}
                      isMobile={isMobile}
                      currentUser={currentUserRef}
                      dashboardBasePath={dashboardBasePath}
                      draftChannelIds={draftChannelIds}
                      classRequestAction={{
                        orgSlug,
                        fallbackHref: `${dashboardBasePath}/s`,
                        canRequestClasses,
                        requestRole,
                        requestableStudents,
                        subjectOptions,
                      }}
                    />
                  );
                })
              )
            ) : (
              <SidebarGroup className="py-0 group-data-[collapsible=icon]:hidden">
                <SidebarMenu>
                  {canFindClassrooms && flatLearningSpaces.length === 0 ? (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        className="text-muted-foreground"
                        onClick={() => setOpenSearch('classrooms')}
                      >
                        <Search />
                        <span>Search all classrooms</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ) : null}
                  {flatLearningSpaces.map((space) => {
                    const channel = space.channels.primaryChannel;
                    const iconKey =
                      space.basics.iconKey ?? channel.basics.iconKey ?? null;
                    const Icon = getLearningSpaceIcon(iconKey, Languages);
                    const subtitle =
                      userProfile.kind === 'educator' || userProfile.kind === 'staff'
                        ? getTutorLearningSpaceSubtitle(space)
                        : (space.basics.subject ?? 'General');
                    const isActive = activeLearningSpaceId === channel.ids.id;
                    const unreadCount = getLearningSpaceItemUnreadCountForUser(
                      space,
                      currentUserRef,
                    );

                    return (
                      <SidebarMenuItem key={space.ids.id} className="py-0.5">
                        <SidebarMenuButton
                          asChild
                          tooltip={space.basics.title}
                          isActive={isActive}
                          className="px-2.5"
                        >
                          <AppLink href={`${dashboardBasePath}/s/${channel.ids.id}`}>
                            <ThemedIconBadge
                              icon={Icon}
                              themeKey={channel.ui?.themeKey ?? null}
                              size="md"
                              className="shrink-0 rounded-full"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium">
                                {space.basics.title}
                              </div>
                              <div className="truncate text-xs text-muted-foreground">
                                {subtitle}
                              </div>
                            </div>
                            {unreadCount > 0 || draftChannelIds.has(channel.ids.id) ? (
                              <span className="ml-auto flex items-center gap-1.5">
                                {draftChannelIds.has(channel.ids.id) ? (
                                  <span className="text-[10px] font-medium text-muted-foreground">
                                    Draft
                                  </span>
                                ) : null}
                                {unreadCount > 0 ? (
                                  <Badge className="h-5 px-1.5 text-[10px]">
                                    {unreadCount}
                                  </Badge>
                                ) : null}
                              </span>
                            ) : null}
                          </AppLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroup>
            )}
          </>
        ) : null}
        {channels.length > 0 ? (
          <>
            <SidebarSeparator className="mx-2" />
            <NavChannels
              channels={channels}
              activeChannelId={activeChannelId}
              dashboardBasePath={dashboardBasePath}
              draftChannelIds={draftChannelIds}
            />
          </>
        ) : null}
        {hasDirectMessages || workspace?.directMessages ? (
          <>
            <SidebarSeparator className="mx-2" />
            <NavDirectMessages
              dms={ownDirectMessages}
              currentUserId={data.user.profile.ids.accountId}
              activeChannelId={activeDirectMessageId ?? null}
              dashboardBasePath={dashboardBasePath}
              draftChannelIds={draftChannelIds}
              onSearch={
                workspace?.directMessages ? () => setOpenSearch('messages') : undefined
              }
            />
          </>
        ) : null}
        {hasSupervisedDirectMessages ? (
          <>
            <SidebarSeparator className="mx-2 group-data-[collapsible=icon]:hidden" />
            <SidebarGroup className="pb-0">
              <SidebarGroupLabel asChild className="uppercase">
                <span className="inline-flex items-center gap-2">
                  <span>Supervised DMs</span>
                </span>
              </SidebarGroupLabel>
              <SidebarGroupContent />
            </SidebarGroup>
            {supervisedDirectMessagesByChild.map(({ child, dms }) => (
              <NavSupervisedDirectMessages
                key={child.ids.accountId}
                child={child}
                dms={dms}
                isOpen={guardianSupervisedDmOpenState[child.ids.accountId] ?? true}
                onOpenChange={(open) =>
                  setGuardianSupervisedDmOpenState((prev) => ({
                    ...prev,
                    [child.ids.accountId]: open,
                  }))
                }
                activeChannelId={activeDirectMessageId ?? null}
                dashboardBasePath={dashboardBasePath}
              />
            ))}
          </>
        ) : null}
      </SidebarContent>
      <SidebarFooter>
        <NavUser
          profile={data.user.profile}
          account={data.user.account}
          onLogout={onLogout}
          onboardingStatus={onboardingStatus}
          onOnboardingComplete={onOnboardingComplete}
          onProfileSave={onProfileSave}
          onChildProfileSave={onChildProfileSave}
          onAccountUpdate={onAccountUpdate}
          onPrefsSave={onPrefsSave}
          onPreferredCurrencySave={onPreferredCurrencySave}
          onLocationSave={onLocationSave}
          onAvatarUpload={onAvatarUpload}
          onAvatarRemove={onAvatarRemove}
          onNotificationPreferenceSave={onNotificationPreferenceSave}
          onNotificationPreferenceScopeDelete={onNotificationPreferenceScopeDelete}
          availableAlertChannels={Array.from(
            new Map(alertChannels.map((channel) => [channel.ids.id, channel])).values(),
          ).map((channel) => ({
            id: channel.ids.id,
            label: resolveAlertChannelLabel(channel, data.user.profile.ids.accountId),
            kind: channel.basics.kind,
          }))}
          availableAlertLearningSpaces={data.collections.learningSpaces.map((space) => ({
            id: space.ids.id,
            label: space.basics.title,
          }))}
          onFamilyInviteCreate={onFamilyInviteCreate}
          onFamilyInviteRemove={onFamilyInviteRemove}
          onChildThemeSave={onChildThemeSave}
          onChildProfileCreate={onChildProfileCreate}
          onFamilyMemberRemove={onFamilyMemberRemove}
          onEducatorProfileSave={onEducatorProfileSave}
          onEducatorAvailabilitySave={onEducatorAvailabilitySave}
          educatorRatesContent={educatorRatesContent}
          onStaffProfileSave={onStaffProfileSave}
          onStatusOverrideSave={onStatusOverrideSave}
          availablePersonas={data.user.availablePersonas ?? null}
          addablePersonas={data.user.addablePersonas ?? null}
          onPersonaSwitch={onPersonaSwitch}
          onPersonaAdd={onPersonaAdd}
          isPersonaSwitchEnabled={isPersonaSwitchEnabled}
          isPersonaAddEnabled={isPersonaAddEnabled}
          isViewingAsChild={Boolean(data.user.isViewingAsChild)}
          viewingAsProfileId={data.user.viewingAsProfileId ?? null}
          childHasAuthAccount={
            data.user.profile.kind === 'child'
              ? Boolean(data.user.profile.accountAuthUserId)
              : undefined
          }
          subjectOptions={subjectOptions}
        />
      </SidebarFooter>
      {workspace?.directMessages ? (
        <DirectMessageSearch
          open={openSearch === 'messages'}
          onOpenChange={(open) => setOpenSearch(open ? 'messages' : null)}
          dms={ownDirectMessages}
          currentUserId={userProfile.ids.accountId}
          dashboardBasePath={dashboardBasePath}
          actions={workspace.directMessages}
          onNavigate={openFromSearch}
        />
      ) : null}
      {canFindClassrooms ? (
        <ClassroomSearch
          open={openSearch === 'classrooms'}
          onOpenChange={(open) => setOpenSearch(open ? 'classrooms' : null)}
          learningSpaces={data.collections.learningSpaces}
          dashboardBasePath={dashboardBasePath}
          onNavigate={openFromSearch}
        />
      ) : null}
    </Sidebar>
  );
}
