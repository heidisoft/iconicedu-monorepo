import { openingPermissions } from '@iconicedu/shared-types';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { MessageReportProvider, SidebarProvider } from '@iconicedu/ui-web';
import { CommunityActions } from '@iconicedu/web/components/community/community-actions';

import { loadFamilyContacts } from '@iconicedu/web/lib/api/family-contacts.server';
import { SidebarShell } from '@iconicedu/web/app/(app)/[orgSlug]/sidebar-shell';
import { buildAdminMenuSections } from '@iconicedu/web/lib/data/admin-menu-sections';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import {
  AdminMenuProvider,
  type AdminMenuOptions,
} from '@iconicedu/web/components/admin/admin-area-menu';
import {
  getDashboardAccountContext,
  getDashboardFamilyViewResolution,
} from '@iconicedu/web/app/(app)/[orgSlug]/_shared/dashboard-auth';
import { loadSidebarContext } from '@iconicedu/web/lib/sidebar/loadSidebarContext';
import { buildSidebarBaseData } from '@iconicedu/web/lib/sidebar/buildSidebarBaseData';
import {
  shouldRedirectToAuthResume,
  WEB_INCOMPLETE_ONBOARDING_LOGIN_REASON,
  WEB_INCOMPLETE_ONBOARDING_REAUTH_COOKIE,
} from '@iconicedu/web/app/(app)/[orgSlug]/layout-auth-gate';
import {
  listActiveOrgSubjectCatalog,
  mapOrgSubjectRowsToOptions,
} from '@iconicedu/web/lib/subjects/queries/org-subject-catalog.query';
import {
  enableAssessments,
  enableChannelDirectory,
  enableSupportQueue,
  enableMessageReports,
  enableCommunityChannels,
  enableConversationAudit,
  enableTutorGifts,
  enableDedicatedStaff,
  enableActivityHistory,
  enableWorkspaceCreation,
} from '@iconicedu/web/flags';

import { reportMessageAction } from '@iconicedu/web/app/actions/messages';

export const metadata: Metadata = {
  title: {
    default: 'Dashboard | ICONIC Academy',
    template: '%s | ICONIC Academy Dashboard',
  },
  description:
    'ICONIC Academy learner dashboard for classes, messages, and progress tracking.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function Layout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const cookieStore = await cookies();
  const { supabase, authUser, account, invite } =
    await getDashboardAccountContext(orgSlug);

  if (
    shouldRedirectToAuthResume({
      account,
      reauthCookieValue:
        cookieStore.get(WEB_INCOMPLETE_ONBOARDING_REAUTH_COOKIE)?.value ?? null,
    })
  ) {
    redirect(`/${orgSlug}/login?reason=${WEB_INCOMPLETE_ONBOARDING_LOGIN_REASON}`);
  }

  if (account.role_status === 'pending' || account.role_status === 'blocked') {
    redirect(`/${orgSlug}/login/pending-access`);
  }

  const familyViewResolution = await getDashboardFamilyViewResolution(
    supabase,
    account.id,
  );
  if (!familyViewResolution) {
    redirect(`/${orgSlug}/login`);
  }

  const baseSidebarData = await buildSidebarBaseData(
    supabase,
    account.org_id,
    familyViewResolution.effectiveProfile.account_id,
    `/${orgSlug}`,
  );
  const { sidebarData, onboardingStatus } = await loadSidebarContext(supabase, {
    authUser,
    account,
    familyInvite: invite,
    baseSidebarData,
    effectiveProfileRow: familyViewResolution.effectiveProfile,
    familySwitchOptions: familyViewResolution.familySwitchOptions.map((option) => ({
      ...option,
      isActive: option.profileId === familyViewResolution.effectiveProfile.id,
    })),
    isViewingAsChild: familyViewResolution.isViewingAsChild,
    viewingAsProfileId: familyViewResolution.viewingAsProfileId,
  });
  const subjectCatalogResponse = await listActiveOrgSubjectCatalog(
    supabase,
    account.org_id,
  );
  const subjectOptions = mapOrgSubjectRowsToOptions(subjectCatalogResponse.data);
  const assessmentsEnabled = await enableAssessments.run({
    identify: { profileId: familyViewResolution.effectiveProfile.id },
  });
  const paymentsEnabled = true;
  // Guardians see booking and Billing; the API checks billing permission per family.
  const billingEnabled =
    Boolean(familyViewResolution.guardianProfile) &&
    !familyViewResolution.isViewingAsChild;
  // Staff billing operations and tutoring billing settings need payment providers.
  const billingOperationsEnabled = paymentsEnabled;
  // Tutors manage availability, away times and rates (TASK-029/037/038).
  const teachingEnabled = familyViewResolution.effectiveProfile.kind === 'educator';
  // Only parents and students request classes, and they do it from booking.
  const classRequestsInBooking =
    Boolean(familyViewResolution.guardianProfile) ||
    familyViewResolution.effectiveProfile.kind === 'child';
  // A parent's preferred currency starts their family's billing currency
  // (ADR-035). Nobody sees a converted amount.
  const preferredCurrencyEnabled =
    Boolean(familyViewResolution.guardianProfile) &&
    !familyViewResolution.isViewingAsChild;
  // ADR-033: gifts to tutors, behind `enable-tutor-gifts` (default off).
  const tutorGiftsEnabled =
    (classRequestsInBooking || teachingEnabled) &&
    (await enableTutorGifts.run({
      identify: { profileId: familyViewResolution.effectiveProfile.id },
    }));
  const extraNav = [
    ...(billingEnabled
      ? [
          { title: 'Book a class', url: `/${orgSlug}/book`, icon: 'book' as const },
          { title: 'Billing', url: `/${orgSlug}/billing`, icon: 'billing' as const },
        ]
      : []),
    ...(teachingEnabled
      ? [
          {
            title: 'Teaching',
            url: `/${orgSlug}/teaching`,
            icon: 'class-schedule' as const,
          },
          // TASK-031: estimated pay, payable lessons and cover-ups owed.
          { title: 'Earnings', url: `/${orgSlug}/earnings`, icon: 'billing' as const },
        ]
      : []),
    // ADR-033: families send cards and gifts, tutors read them and thank them.
    // The academy's own switch lives in its gift settings; the page says when it is off.
    ...(tutorGiftsEnabled
      ? [
          {
            title: 'Gifts',
            url: teachingEnabled ? `/${orgSlug}/gifts?tab=received` : `/${orgSlug}/gifts`,
            icon: 'gift' as const,
          },
        ]
      : []),
  ];
  const navData = extraNav.length
    ? {
        ...sidebarData,
        navigation: {
          ...sidebarData.navigation,
          navMain: [...sidebarData.navigation.navMain, ...extraNav],
        },
      }
    : sidebarData;
  // Admin menus follow the person's role permissions (Settings → Roles & permissions).
  // The sidebar shows admin links to staff profiles only, so only they need asking.
  const isStaff = familyViewResolution.effectiveProfile.kind === 'staff';
  const staffAccess = isStaff ? await getOrgAccess(account.org_id) : null;
  // With the team permissions in use, which open their areas (ADR-037).
  const adminPermissions = staffAccess ? openingPermissions(staffAccess) : null;
  const memberPoliciesEnabled = isStaff;
  const conversationAuditEnabled =
    isStaff &&
    (await enableConversationAudit.run({
      identify: { profileId: familyViewResolution.effectiveProfile.id },
    }));
  const isOwner = Boolean(
    sidebarData.user.account?.access?.userRoles?.some(
      ({ roleKey }) => roleKey === 'owner',
    ),
  );
  // The API checks both again.
  const canCreateWorkspace =
    isOwner &&
    (await enableWorkspaceCreation.run({ identify: { authUserId: authUser.id } }));
  const channelDirectoryEnabled = await enableChannelDirectory.run({
    identify: { profileId: familyViewResolution.effectiveProfile.id },
  });
  const supportQueueEnabled =
    isStaff &&
    (await enableSupportQueue.run({
      identify: { profileId: familyViewResolution.effectiveProfile.id },
    }));
  const dedicatedStaffEnabled =
    isStaff &&
    (await enableDedicatedStaff.run({
      identify: { profileId: familyViewResolution.effectiveProfile.id },
    }));
  const activityHistoryEnabled = await enableActivityHistory.run({
    identify: { profileId: familyViewResolution.effectiveProfile.id },
  });
  const messageReportsEnabled = await enableMessageReports.run({
    identify: { profileId: familyViewResolution.effectiveProfile.id },
  });
  const communityEnabled = await enableCommunityChannels.run({
    identify: { profileId: familyViewResolution.effectiveProfile.id },
  });
  // A parent's contact in the sidebar (ADR-029); loadFamilyContacts checks the flag.
  const familyContacts =
    familyViewResolution.guardianProfile && !familyViewResolution.isViewingAsChild
      ? await loadFamilyContacts(
          supabase,
          account.org_id,
          familyViewResolution.guardianProfile,
        )
      : [];
  const adminCan = adminPermissionCheck(adminPermissions);
  const adminMenu: AdminMenuOptions = {
    basePath: `/${orgSlug}`,
    payments: paymentsEnabled,
    billingOperations: billingOperationsEnabled,
    memberPolicies: memberPoliciesEnabled,
    conversationAudit: conversationAuditEnabled,
    supportQueue: supportQueueEnabled,
    moderation: isStaff && messageReportsEnabled,
    community: isStaff && communityEnabled,
    assessments: assessmentsEnabled,
    dedicatedStaff: dedicatedStaffEnabled,
    teamsPage: !staffAccess || staffAccess.permissions.includes('users.view'),
    permissions: adminPermissions,
    rolePermissions: staffAccess?.permissions ?? null,
  };

  return (
    <SidebarProvider>
      <SidebarShell
        data={navData}
        initialOnboardingStatus={onboardingStatus}
        bookingEnabledForGuardian={billingEnabled}
        classRequestsInBooking={classRequestsInBooking}
        isPersonaSwitchEnabled
        isPersonaAddEnabled
        adminSections={buildAdminMenuSections(`/${orgSlug}`, {
          includeAssessments: assessmentsEnabled,
          includeBillingOperations: billingOperationsEnabled,
          includePaymentSettings: paymentsEnabled,
          includeMemberPolicies: memberPoliciesEnabled,
          includeConversationAudit: conversationAuditEnabled,
          includeSupportQueue: supportQueueEnabled,
          includeModeration: isStaff && messageReportsEnabled,
          includeCommunity: isStaff && communityEnabled,
          can: adminCan,
        })}
        adminMenu={adminMenu}
        canCreateWorkspace={canCreateWorkspace}
        subjectOptions={subjectOptions}
        teachingEnabled={teachingEnabled}
        preferredCurrencyEnabled={preferredCurrencyEnabled}
        channelDirectoryEnabled={channelDirectoryEnabled}
        activityHistoryEnabled={activityHistoryEnabled}
        familyContacts={familyContacts}
      >
        <AdminMenuProvider value={adminMenu}>
          <MessageReportProvider
            reportMessage={messageReportsEnabled ? reportMessageAction : undefined}
          >
            <CommunityActions
              basePath={`/${orgSlug}`}
              canBlock={
                communityEnabled &&
                !familyViewResolution.isViewingAsChild &&
                familyViewResolution.effectiveProfile.kind !== 'child'
              }
              canPublish={
                communityEnabled &&
                Boolean(adminPermissions?.includes('community.moderate'))
              }
            >
              {children}
            </CommunityActions>
          </MessageReportProvider>
        </AdminMenuProvider>
      </SidebarShell>
    </SidebarProvider>
  );
}
