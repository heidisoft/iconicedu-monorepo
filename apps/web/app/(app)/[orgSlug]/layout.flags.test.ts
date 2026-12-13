import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  sidebarShellMock,
  createSupabaseServerClientMock,
  requireAuthedUserMock,
  cookiesMock,
  buildOrgBySlugMock,
  getOrCreateAccountMock,
  getAccountByIdMock,
  buildSidebarBaseDataMock,
  loadSidebarContextMock,
  resolveEffectiveProfileForAccountInOrgMock,
  listActiveOrgSubjectCatalogMock,
  mapOrgSubjectRowsToOptionsMock,
  buildAdminMenuSectionsMock,
  enableAssessmentsRunMock,
  enablePaymentProvidersRunMock,
  enableMemberPoliciesRunMock,
  getOrgAccessMock,
  shouldRedirectToAuthResumeMock,
  resolveOrgDashboardPathMock,
  redirectMock,
  notFoundMock,
} = vi.hoisted(() => ({
  sidebarShellMock: vi.fn(() => null),
  createSupabaseServerClientMock: vi.fn(),
  requireAuthedUserMock: vi.fn(),
  cookiesMock: vi.fn(),
  buildOrgBySlugMock: vi.fn(),
  getOrCreateAccountMock: vi.fn(),
  getAccountByIdMock: vi.fn(),
  buildSidebarBaseDataMock: vi.fn(),
  loadSidebarContextMock: vi.fn(),
  resolveEffectiveProfileForAccountInOrgMock: vi.fn(),
  listActiveOrgSubjectCatalogMock: vi.fn(),
  mapOrgSubjectRowsToOptionsMock: vi.fn(),
  buildAdminMenuSectionsMock: vi.fn(),
  enableAssessmentsRunMock: vi.fn(),
  enablePaymentProvidersRunMock: vi.fn(),
  enableMemberPoliciesRunMock: vi.fn(),
  getOrgAccessMock: vi.fn(),
  shouldRedirectToAuthResumeMock: vi.fn(),
  resolveOrgDashboardPathMock: vi.fn(),
  redirectMock: vi.fn(),
  notFoundMock: vi.fn(),
}));

vi.mock('@iconicedu/ui-web', () => ({
  SidebarProvider: ({ children }: { children: unknown }) => children,
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/sidebar-shell', () => ({
  SidebarShell: (props: unknown) => sidebarShellMock(props),
}));

vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: (...args: unknown[]) =>
    createSupabaseServerClientMock(...args),
}));

vi.mock('@iconicedu/web/lib/auth/requireAuthedUser', () => ({
  requireAuthedUser: (...args: unknown[]) => requireAuthedUserMock(...args),
}));

vi.mock('next/headers', () => ({
  cookies: (...args: unknown[]) => cookiesMock(...args),
}));

vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: (...args: unknown[]) => buildOrgBySlugMock(...args),
}));

vi.mock('@iconicedu/web/lib/accounts/getOrCreateAccount', () => ({
  getOrCreateAccount: (...args: unknown[]) => getOrCreateAccountMock(...args),
}));

vi.mock('@iconicedu/web/lib/accounts/queries/accounts.query', () => ({
  getAccountById: (...args: unknown[]) => getAccountByIdMock(...args),
}));

vi.mock('@iconicedu/web/lib/sidebar/buildSidebarBaseData', () => ({
  buildSidebarBaseData: (...args: unknown[]) => buildSidebarBaseDataMock(...args),
}));

vi.mock('@iconicedu/web/lib/sidebar/loadSidebarContext', () => ({
  loadSidebarContext: (...args: unknown[]) => loadSidebarContextMock(...args),
}));

vi.mock('@iconicedu/web/lib/family-view/effective-profile', () => ({
  resolveEffectiveProfileForAccountInOrg: (...args: unknown[]) =>
    resolveEffectiveProfileForAccountInOrgMock(...args),
}));

vi.mock('@iconicedu/web/lib/subjects/queries/org-subject-catalog.query', () => ({
  listActiveOrgSubjectCatalog: (...args: unknown[]) =>
    listActiveOrgSubjectCatalogMock(...args),
  mapOrgSubjectRowsToOptions: (...args: unknown[]) =>
    mapOrgSubjectRowsToOptionsMock(...args),
}));

vi.mock('@iconicedu/web/lib/data/admin-menu-sections', () => ({
  buildAdminMenuSections: (...args: unknown[]) => buildAdminMenuSectionsMock(...args),
}));

vi.mock('@iconicedu/web/flags', () => ({
  enableAssessments: {
    run: (...args: unknown[]) => enableAssessmentsRunMock(...args),
  },
  enablePaymentProviders: {
    run: (...args: unknown[]) => enablePaymentProvidersRunMock(...args),
  },
  enableMemberPolicies: {
    run: (...args: unknown[]) => enableMemberPoliciesRunMock(...args),
  },
}));

vi.mock('@iconicedu/web/lib/admin/org-access.server', () => ({
  getOrgAccess: (...args: unknown[]) => getOrgAccessMock(...args),
}));

vi.mock('@iconicedu/web/app/(app)/[orgSlug]/layout-auth-gate', () => ({
  shouldRedirectToAuthResume: (...args: unknown[]) =>
    shouldRedirectToAuthResumeMock(...args),
  WEB_INCOMPLETE_ONBOARDING_LOGIN_REASON: 'incomplete-onboarding',
  WEB_INCOMPLETE_ONBOARDING_REAUTH_COOKIE: 'iconicedu-incomplete-onboarding-reauth',
}));

vi.mock('@iconicedu/web/lib/org/resolve-dashboard-path', () => ({
  resolveOrgDashboardPath: (...args: unknown[]) => resolveOrgDashboardPathMock(...args),
}));

vi.mock('next/navigation', () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
  notFound: (...args: unknown[]) => notFoundMock(...args),
}));

import Layout from '@iconicedu/web/app/(app)/[orgSlug]/layout';

describe('org layout persona flags', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.DEBUG_POSTHOG_FLAGS;

    sidebarShellMock.mockReset();
    createSupabaseServerClientMock.mockReset();
    requireAuthedUserMock.mockReset();
    cookiesMock.mockReset();
    buildOrgBySlugMock.mockReset();
    getOrCreateAccountMock.mockReset();
    getAccountByIdMock.mockReset();
    buildSidebarBaseDataMock.mockReset();
    loadSidebarContextMock.mockReset();
    resolveEffectiveProfileForAccountInOrgMock.mockReset();
    listActiveOrgSubjectCatalogMock.mockReset();
    mapOrgSubjectRowsToOptionsMock.mockReset();
    buildAdminMenuSectionsMock.mockReset();
    enableAssessmentsRunMock.mockReset();
    enablePaymentProvidersRunMock.mockReset();
    shouldRedirectToAuthResumeMock.mockReset();
    resolveOrgDashboardPathMock.mockReset();
    redirectMock.mockReset();
    notFoundMock.mockReset();

    createSupabaseServerClientMock.mockResolvedValue({} as never);
    requireAuthedUserMock.mockResolvedValue({ id: 'auth-1', email: 'parent@test.com' });
    cookiesMock.mockResolvedValue({
      get: vi.fn(() => undefined),
    });
    buildOrgBySlugMock.mockResolvedValue({ id: 'org-1', slug: 'iconic-academy' });
    getOrCreateAccountMock.mockResolvedValue({
      account: {
        id: 'account-1',
        org_id: 'org-1',
        role_status: 'active',
        auth_user_id: 'auth-1',
      },
      invite: null,
    });
    getAccountByIdMock.mockResolvedValue({
      data: {
        id: 'account-1',
        org_id: 'org-1',
        role_status: 'active',
        auth_user_id: 'auth-1',
      },
    });
    shouldRedirectToAuthResumeMock.mockReturnValue(false);
    resolveEffectiveProfileForAccountInOrgMock.mockResolvedValue({
      effectiveProfile: { id: 'profile-1', account_id: 'account-1', org_id: 'org-1' },
      familySwitchOptions: [],
      isViewingAsChild: false,
      viewingAsProfileId: null,
    });
    buildSidebarBaseDataMock.mockResolvedValue({
      navigation: {},
      collections: { directMessages: [] },
    });
    loadSidebarContextMock.mockResolvedValue({
      sidebarData: {
        user: {
          profile: { ids: { id: 'profile-1', orgId: 'org-1' } },
        },
      },
      onboardingStatus: null,
    });
    listActiveOrgSubjectCatalogMock.mockResolvedValue({ data: [], error: null });
    mapOrgSubjectRowsToOptionsMock.mockReturnValue([]);
    buildAdminMenuSectionsMock.mockReturnValue([]);
    enableAssessmentsRunMock.mockResolvedValue(false);
    enablePaymentProvidersRunMock.mockResolvedValue(false);
    enableMemberPoliciesRunMock.mockReset();
    enableMemberPoliciesRunMock.mockResolvedValue(false);
    getOrgAccessMock.mockReset();
    getOrgAccessMock.mockResolvedValue({ permissions: ['settings.signup'] });
    resolveOrgDashboardPathMock.mockResolvedValue('/iconic-academy');
  });

  it('passes persona availability into SidebarShell as enabled by default', async () => {
    const element = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });

    const sidebarShellElement = (element as { props?: { children?: unknown } }).props
      ?.children as { props?: Record<string, unknown> } | undefined;
    expect(sidebarShellElement?.props?.isPersonaSwitchEnabled).toBe(true);
    expect(sidebarShellElement?.props?.isPersonaAddEnabled).toBe(true);
    expect(buildAdminMenuSectionsMock).toHaveBeenCalledWith(
      '/iconic-academy',
      expect.objectContaining({
        includeReports: false,
        includeAssessments: false,
        includeBillingOperations: false,
        includePaymentSettings: false,
      }),
    );
  });

  it('shows payment settings when the flag is on for the organization', async () => {
    enablePaymentProvidersRunMock.mockResolvedValue(true);
    const layout = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    expect(enablePaymentProvidersRunMock).toHaveBeenCalledWith({
      identify: { orgId: 'org-1' },
    });
    // Payment settings are listed in the Settings area's side menu.
    const shell = (layout as React.ReactElement<{ children: React.ReactElement }>).props
      .children;
    const provider = (shell as React.ReactElement<{ children: React.ReactElement }>).props
      .children;
    expect(
      (provider as React.ReactElement<{ value: { payments: boolean } }>).props.value,
    ).toMatchObject({ basePath: '/iconic-academy', payments: true });
  });

  it('adds booking and Billing for guardians', async () => {
    resolveEffectiveProfileForAccountInOrgMock.mockResolvedValue({
      effectiveProfile: { id: 'profile-1', account_id: 'account-1', org_id: 'org-1' },
      guardianProfile: { id: 'profile-1' },
      familySwitchOptions: [],
      isViewingAsChild: false,
      viewingAsProfileId: null,
    });
    loadSidebarContextMock.mockResolvedValue({
      sidebarData: {
        user: { profile: { ids: { id: 'profile-1', orgId: 'org-1' } } },
        navigation: {
          navMain: [{ title: 'Home', url: '/iconic-academy', icon: 'home' }],
        },
      },
      onboardingStatus: null,
    });
    const element = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    const shell = (
      element as {
        props?: {
          children?: {
            props?: {
              data?: unknown;
              bookingEnabledForGuardian?: boolean;
              classRequestsInBooking?: boolean;
            };
          };
        };
      }
    ).props?.children;
    expect(shell?.props?.bookingEnabledForGuardian).toBe(true);
    // Class requests now start from booking instead of Explore Classes.
    expect(shell?.props?.classRequestsInBooking).toBe(true);
    expect(shell?.props?.data).toMatchObject({
      navigation: {
        navMain: [
          { title: 'Home' },
          { title: 'Book a class', url: '/iconic-academy/book', icon: 'book' },
          { title: 'Billing', url: '/iconic-academy/billing', icon: 'billing' },
        ],
      },
    });
  });

  it('shows billing operations to staff when payments are on', async () => {
    enablePaymentProvidersRunMock.mockResolvedValue(true);
    await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    expect(buildAdminMenuSectionsMock).toHaveBeenCalledWith(
      '/iconic-academy',
      expect.objectContaining({ includeBillingOperations: true }),
    );
  });

  it('opens member rules in the admin menus for staff when the flag is on', async () => {
    enableMemberPoliciesRunMock.mockResolvedValue(true);
    resolveEffectiveProfileForAccountInOrgMock.mockResolvedValue({
      effectiveProfile: {
        id: 'profile-1',
        account_id: 'account-1',
        org_id: 'org-1',
        kind: 'staff',
      },
      familySwitchOptions: [],
      isViewingAsChild: false,
      viewingAsProfileId: null,
    });
    const element = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    expect(enableMemberPoliciesRunMock).toHaveBeenCalledWith({
      identify: { orgId: 'org-1' },
    });
    expect(buildAdminMenuSectionsMock).toHaveBeenCalledWith(
      '/iconic-academy',
      expect.objectContaining({ includeMemberPolicies: true }),
    );
    const shell = (element as React.ReactElement<{ children: React.ReactElement }>).props
      .children;
    const provider = (shell as React.ReactElement<{ children: React.ReactElement }>).props
      .children;
    expect(
      (provider as React.ReactElement<{ value: { memberPolicies: boolean } }>).props
        .value,
    ).toMatchObject({ memberPolicies: true, permissions: ['settings.signup'] });
  });

  it('does not ask for the member rules flag for someone who is not staff', async () => {
    await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    expect(enableMemberPoliciesRunMock).not.toHaveBeenCalled();
    expect(getOrgAccessMock).not.toHaveBeenCalled();
  });

  it('moves a student’s class requests to booking', async () => {
    resolveEffectiveProfileForAccountInOrgMock.mockResolvedValue({
      effectiveProfile: {
        id: 'child-1',
        account_id: 'account-1',
        org_id: 'org-1',
        kind: 'child',
      },
      guardianProfile: null,
      familySwitchOptions: [],
      isViewingAsChild: false,
      viewingAsProfileId: null,
    });
    const element = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    const shell = (
      element as {
        props?: {
          children?: {
            props?: {
              bookingEnabledForGuardian?: boolean;
              classRequestsInBooking?: boolean;
            };
          };
        };
      }
    ).props?.children;
    expect(shell?.props?.bookingEnabledForGuardian).toBe(false);
    expect(shell?.props?.classRequestsInBooking).toBe(true);
  });

  it('gives booking and class requests only to families', async () => {
    const element = await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    const shell = (
      element as {
        props?: {
          children?: {
            props?: {
              bookingEnabledForGuardian?: boolean;
              classRequestsInBooking?: boolean;
            };
          };
        };
      }
    ).props?.children;
    expect(shell?.props?.bookingEnabledForGuardian).toBe(false);
    expect(shell?.props?.classRequestsInBooking).toBe(false);
  });

  it('does not emit layout debug logs', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });
    expect(infoSpy).not.toHaveBeenCalled();
  });

  it('does not emit layout debug logs when posthog flag debugging is enabled', async () => {
    process.env.DEBUG_POSTHOG_FLAGS = 'true';
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await Layout({
      children: null,
      params: Promise.resolve({ orgSlug: 'iconic-academy' }),
    });

    expect(infoSpy).not.toHaveBeenCalled();
  });
});
