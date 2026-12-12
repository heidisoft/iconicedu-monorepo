import { describe, expect, it } from 'vitest';

import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';
import { buildAdminMenuSections } from '@iconicedu/web/lib/data/admin-menu-sections';

describe('buildAdminMenuSections', () => {
  it('gives each admin area one link to its main page and no sub-links', () => {
    const sections = buildAdminMenuSections('/iconic-academy');
    expect(sections.map(({ title, url }) => [title, url])).toEqual([
      ['Users', '/iconic-academy/admin/users'],
      ['Classrooms', '/iconic-academy/admin/classrooms'],
      ['Channels', '/iconic-academy/admin/channels'],
      ['Activity', '/iconic-academy/admin/activity'],
      ['Settings', '/iconic-academy/admin/settings/general'],
    ]);
    expect(sections.some((section) => 'links' in section)).toBe(false);
  });

  it('keeps an area highlighted on its other pages', () => {
    const sections = buildAdminMenuSections('/iconic-academy');
    const byTitle = (title: string) =>
      sections.find((section) => section.title === title);
    expect(byTitle('Classrooms')?.activePaths).toEqual([
      '/iconic-academy/admin/attendance',
    ]);
    expect(byTitle('Settings')?.activePaths).toEqual([
      '/iconic-academy/admin/settings',
      '/iconic-academy/admin/tools',
    ]);
  });

  it('adds assessments and billing operations only when their flags are on', () => {
    const titles = (options?: Parameters<typeof buildAdminMenuSections>[1]) =>
      buildAdminMenuSections('/iconic-academy', options).map(({ title }) => title);
    expect(titles()).not.toContain('Assessments');
    expect(titles()).not.toContain('Billing operations');

    const sections = buildAdminMenuSections('/iconic-academy', {
      includeAssessments: true,
      includeBillingOperations: true,
    });
    expect(sections[1]).toMatchObject({
      title: 'Assessments',
      url: '/iconic-academy/admin/assessments',
    });
    expect(sections.find(({ title }) => title === 'Billing operations')?.url).toBe(
      '/iconic-academy/admin/billing',
    );
  });

  it('shows only the areas the person may use', () => {
    const titles = (
      permissions: Parameters<typeof adminPermissionCheck>[0],
      extra: Parameters<typeof buildAdminMenuSections>[1] = {},
    ) =>
      buildAdminMenuSections('/i', {
        includeAssessments: true,
        includeBillingOperations: true,
        includePaymentSettings: true,
        ...extra,
        can: adminPermissionCheck(permissions),
      }).map(({ title, url }) => [title, url]);

    // Built-in staff: the day-to-day areas, no Settings.
    expect(titles(['users.view', 'classrooms.view', 'channels.view'])).toEqual([
      ['Users', '/i/admin/users'],
      ['Classrooms', '/i/admin/classrooms'],
      ['Channels', '/i/admin/channels'],
    ]);
    // Settings opens on the first page the person may use.
    expect(titles(['roles.manage'])).toEqual([['Settings', '/i/admin/settings/roles']]);
    expect(titles(['settings.subjects', 'settings.tools'])).toEqual([
      ['Settings', '/i/admin/settings/subjects'],
    ]);
    // An action alone opens nothing: each area needs its view permission.
    expect(titles(['users.invite', 'channels.create'])).toEqual([]);
    // Billing operations needs billing view; payment settings needs its own permission.
    expect(titles(['billing.view', 'billing.settings'])).toEqual([
      ['Billing operations', '/i/admin/billing'],
      ['Settings', '/i/admin/settings/payments'],
    ]);
    expect(titles(['billing.view', 'billing.refund'])).toEqual([
      ['Billing operations', '/i/admin/billing'],
    ]);
    // Sign-up rules and the audit log open Settings only while their flag is on.
    expect(titles(['settings.signup', 'audit.view'])).toEqual([]);
    expect(
      titles(['audit.view', 'settings.tools'], { includeMemberPolicies: true }),
    ).toEqual([['Settings', '/i/admin/settings/audit']]);
    expect(titles([])).toEqual([]);
    // Unknown access (the API could not answer) shows every area.
    expect(titles(null)).toHaveLength(7);
  });
});
