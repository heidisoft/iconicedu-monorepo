import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { SidebarProvider } from '@iconicedu/ui-web';

import { SidebarShell } from '@iconicedu/web/app/(app)/[orgSlug]/sidebar-shell';
import { buildAdminMenuSections } from '@iconicedu/web/lib/data/admin-menu-sections';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';
import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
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
  enablePaymentProviders,
  enableTutoringBooking,
  enableMemberPolicies,
} from '@iconicedu/web/flags';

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
  const paymentsEnabled = await enablePaymentProviders.run({
    identify: { orgId: account.org_id },
  });
  // Asked at most once, and only for someone it applies to.
  let tutoringBooking: Promise<boolean> | undefined;
  const tutoringBookingEnabled = () =>
    (tutoringBooking ??= enableTutoringBooking.run({
      identify: { orgId: account.org_id },
    }));
  // Guardians see booking and Billing; the API checks billing permission per family.
  const billingEnabled =
    Boolean(familyViewResolution.guardianProfile) &&
    !familyViewResolution.isViewingAsChild &&
    (await tutoringBookingEnabled());
  // Staff billing operations and tutoring billing settings need payments and booking.
  const billingOperationsEnabled = paymentsEnabled && (await tutoringBookingEnabled());
  // Tutors manage availability, away times and rates once booking is on (TASK-029/037/038).
  const teachingEnabled =
    familyViewResolution.effectiveProfile.kind === 'educator' &&
    (await tutoringBookingEnabled());
  // "≈" estimates in a preferred currency sit beside billing and teaching amounts, so they follow those flags.
  const currencyEstimatesEnabled = billingEnabled || teachingEnabled;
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
  const includeReports = false;
  // Admin menus follow the person's role permissions (Settings → Roles & permissions).
  // The sidebar shows admin links to staff profiles only, so only they need asking.
  const isStaff = familyViewResolution.effectiveProfile.kind === 'staff';
  const adminPermissions = isStaff
    ? ((await getOrgAccess(account.org_id))?.permissions ?? null)
    : null;
  const memberPoliciesEnabled =
    isStaff && (await enableMemberPolicies.run({ identify: { orgId: account.org_id } }));

  return (
    <SidebarProvider>
      <SidebarShell
        data={navData}
        initialOnboardingStatus={onboardingStatus}
        bookingEnabledForGuardian={billingEnabled}
        isPersonaSwitchEnabled
        isPersonaAddEnabled
        adminSections={buildAdminMenuSections(`/${orgSlug}`, {
          includeReports,
          includeAssessments: assessmentsEnabled,
          includeBillingOperations: billingOperationsEnabled,
          includePaymentSettings: paymentsEnabled,
          includeMemberPolicies: memberPoliciesEnabled,
          can: adminPermissionCheck(adminPermissions),
        })}
        subjectOptions={subjectOptions}
        teachingEnabled={teachingEnabled}
        currencyEstimatesEnabled={currencyEstimatesEnabled}
      >
        <AdminMenuProvider
          value={{
            basePath: `/${orgSlug}`,
            payments: paymentsEnabled,
            billingOperations: billingOperationsEnabled,
            memberPolicies: memberPoliciesEnabled,
            permissions: adminPermissions,
          }}
        >
          {children}
        </AdminMenuProvider>
      </SidebarShell>
    </SidebarProvider>
  );
}
