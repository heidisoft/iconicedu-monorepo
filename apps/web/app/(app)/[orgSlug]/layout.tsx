import { hasAddOn, openingPermissions } from '@iconicedu/shared-types';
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
import { getSubjectOptionsOrDefaults } from '@iconicedu/web/lib/api/subject-catalog';
import { enableAssessments } from '@iconicedu/web/flags';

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
  const { supabase, authUser, account } = await getDashboardAccountContext(orgSlug);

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
    baseSidebarData,
    effectiveProfileRow: familyViewResolution.effectiveProfile,
    familySwitchOptions: familyViewResolution.familySwitchOptions.map((option) => ({
      ...option,
      isActive: option.profileId === familyViewResolution.effectiveProfile.id,
    })),
    isViewingAsChild: familyViewResolution.isViewingAsChild,
    viewingAsProfileId: familyViewResolution.viewingAsProfileId,
  });
  const subjectOptions = await getSubjectOptionsOrDefaults(supabase, account.org_id);
  // The person's access and the organization's add-ons (ADR-040 §8), asked once.
  const orgAccess = await getOrgAccess(account.org_id);
  // Assessments are released by the platform flag and used when the add-on is on.
  const assessmentsEnabled =
    hasAddOn(orgAccess, 'assessments') &&
    (await enableAssessments.run({
      identify: { profileId: familyViewResolution.effectiveProfile.id },
    }));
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
  // ADR-033: gifts to tutors, for families who book and for tutors, when the
  // organization has the Tutor gifts add-on on.
  const tutorGiftsEnabled =
    hasAddOn(orgAccess, 'tutor_gifts') && (classRequestsInBooking || teachingEnabled);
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
    // Within the add-on, the gift settings switch sending on or off; the page says so.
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
  const staffAccess = isStaff ? orgAccess : null;
  // With the team permissions in use, which open their areas (ADR-037).
  const adminPermissions = staffAccess ? openingPermissions(staffAccess) : null;
  const memberPoliciesEnabled = isStaff;
  const isOwner = Boolean(
    sidebarData.user.account?.access?.userRoles?.some(
      ({ roleKey }) => roleKey === 'owner',
    ),
  );
  // The API checks this again.
  const canCreateWorkspace = isOwner;
  // A parent's contact in the sidebar (ADR-029).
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
    assessments: assessmentsEnabled,
    teamsPage: !staffAccess || staffAccess.permissions.includes('users.view'),
    permissions: adminPermissions,
    rolePermissions: staffAccess?.permissions ?? null,
    // Unanswered means none: an add-on's pages are never offered on a guess.
    addOns: orgAccess?.addOns ?? [],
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
          includeCommunity: hasAddOn(orgAccess, 'community_channels'),
          can: adminCan,
        })}
        adminMenu={adminMenu}
        canCreateWorkspace={canCreateWorkspace}
        subjectOptions={subjectOptions}
        teachingEnabled={teachingEnabled}
        preferredCurrencyEnabled={preferredCurrencyEnabled}
        familyContacts={familyContacts}
        browseChannels={hasAddOn(orgAccess, 'community_channels')}
      >
        <AdminMenuProvider value={adminMenu}>
          <MessageReportProvider reportMessage={reportMessageAction}>
            <CommunityActions
              basePath={`/${orgSlug}`}
              canBlock={
                !familyViewResolution.isViewingAsChild &&
                familyViewResolution.effectiveProfile.kind !== 'child'
              }
              canPublish={Boolean(adminPermissions?.includes('community.moderate'))}
            >
              {children}
            </CommunityActions>
          </MessageReportProvider>
        </AdminMenuProvider>
      </SidebarShell>
    </SidebarProvider>
  );
}
