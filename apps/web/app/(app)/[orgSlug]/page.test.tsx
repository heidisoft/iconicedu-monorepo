// @vitest-environment jsdom

import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

import { HomePageContent } from './home-page-content';

const buildDashboardHomeInfographicMetricsMock = vi.fn();
const getDashboardAccountContextMock = vi.fn(async () => ({
  supabase: { key: 'supabase-client' },
  account: { id: 'account-1', org_id: 'org-1' },
}));
const guardianProfile = {
  kind: 'guardian',
  ids: { id: 'guardian-1', orgId: 'org-1', accountId: 'account-1' },
  profile: { displayName: 'Riley Morgan' },
  prefs: { timezone: 'America/New_York' },
  children: {
    items: [{ ids: { id: 'child-1' }, profile: { displayName: 'Maya Morgan' } }],
  },
};
const getDashboardProfileContextMock = vi.fn(async () => ({
  currentUserProfile: guardianProfile,
}));

vi.mock('./_shared/dashboard-auth', () => ({
  getDashboardAccountContext: (...args: unknown[]) =>
    getDashboardAccountContextMock(...args),
  getDashboardProfileContext: (...args: unknown[]) =>
    getDashboardProfileContextMock(...args),
}));

vi.mock('../../../lib/dashboard/home-infographic-metrics', () => ({
  buildDashboardHomeInfographicMetrics: (...args: unknown[]) =>
    buildDashboardHomeInfographicMetricsMock(...args),
}));

const staffHomeContentMock = vi.fn(() => null);
vi.mock('./staff-home/staff-home-content', () => ({
  StaffHomeContent: (props: unknown) => staffHomeContentMock(props),
}));

const memberHomeContentMock = vi.fn(() => null);
vi.mock('./member-home/member-home-content', () => ({
  MemberHomeContent: (props: unknown) => memberHomeContentMock(props),
}));

const getUserRolesMock = vi.fn(async () => ({ data: [], error: null }));
vi.mock('@iconicedu/web/lib/api/family-contacts.server', () => ({
  loadFamilyContacts: vi.fn(async () => []),
}));
vi.mock('@iconicedu/web/lib/profile/queries/roles.query', () => ({
  getUserRoles: (...args: unknown[]) => getUserRolesMock(...args),
}));

async function renderHome() {
  render((await HomePageContent({ orgSlug: 'iconic-academy' })) as React.ReactElement);
}

describe('Home page', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads the viewer’s metrics in their timezone', async () => {
    buildDashboardHomeInfographicMetricsMock.mockResolvedValueOnce({
      activeRole: 'parents',
      isStaffView: false,
    });
    await renderHome();
    expect(buildDashboardHomeInfographicMetricsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        orgSlug: 'iconic-academy',
        timezone: 'America/New_York',
        isOrgAdminView: false,
        currentUserProfile: expect.objectContaining({ kind: 'guardian' }),
      }),
    );
  });

  it('flags an org admin (by role grant) so the builder shows org-wide completion totals', async () => {
    getUserRolesMock.mockResolvedValueOnce({
      data: [{ role_key: 'admin' }],
      error: null,
    } as never);
    buildDashboardHomeInfographicMetricsMock.mockResolvedValueOnce({
      activeRole: 'tutors',
      isStaffView: false,
    });
    await renderHome();
    expect(buildDashboardHomeInfographicMetricsMock).toHaveBeenCalledWith(
      expect.objectContaining({ isOrgAdminView: true }),
    );
    expect(memberHomeContentMock).toHaveBeenCalledWith(
      expect.objectContaining({ isOrgAdmin: true }),
    );
  });

  it.each([
    ['staff', true, staffHomeContentMock, memberHomeContentMock],
    ['everyone else', false, memberHomeContentMock, staffHomeContentMock],
  ])('gives %s their own Home', async (_who, isStaffView, shown, other) => {
    const metrics = { activeRole: 'parents', isStaffView };
    buildDashboardHomeInfographicMetricsMock.mockResolvedValueOnce(metrics);
    await renderHome();
    expect(shown).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        orgSlug: 'iconic-academy',
        metrics,
        profile: guardianProfile,
      }),
    );
    expect(other).not.toHaveBeenCalled();
  });
});
