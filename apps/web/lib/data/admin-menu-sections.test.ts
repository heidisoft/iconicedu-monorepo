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
      ['System', '/iconic-academy/admin/activity'],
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
    expect(byTitle('System')?.activePaths).toEqual([
      '/iconic-academy/admin/activity',
      '/iconic-academy/admin/tools',
      '/iconic-academy/admin/settings/activity',
      '/iconic-academy/admin/settings/audit',
    ]);
  });

  it('adds assessments and billing operations only when their flags are on', () => {
    const titles = (options?: Parameters<typeof buildAdminMenuSections>[1]) =>
      buildAdminMenuSections('/iconic-academy', options).map(({ title }) => title);
    expect(titles()).not.toContain('Assessments');
    expect(titles()).not.toContain('Billing');

    const sections = buildAdminMenuSections('/iconic-academy', {
      includeAssessments: true,
      includeBillingOperations: true,
    });
    expect(sections[1]).toMatchObject({
      title: 'Assessments',
      url: '/iconic-academy/admin/assessments',
    });
    expect(sections.find(({ title }) => title === 'Billing')?.url).toBe(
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
        ...extra,
        can: adminPermissionCheck(permissions),
      }).map(({ title, url }) => [title, url]);

    // Built-in staff: the day-to-day areas, no Settings.
    expect(titles(['users.view', 'classrooms.view', 'channels.view'])).toEqual([
      ['Users', '/i/admin/users'],
      ['Classrooms', '/i/admin/classrooms'],
      ['Channels', '/i/admin/channels'],
    ]);
    // Settings is in the menu under the logo; System opens on the first usable page.
    expect(titles(['roles.manage'])).toEqual([]);
    expect(titles(['settings.subjects', 'settings.tools'])).toEqual([
      ['System', '/i/admin/tools'],
    ]);
    // An action alone opens nothing: each area needs its view permission.
    expect(titles(['users.invite', 'channels.create'])).toEqual([]);
    // Billing needs billing view.
    expect(titles(['billing.view', 'billing.settings'])).toEqual([
      ['Billing', '/i/admin/billing'],
    ]);
    expect(titles(['billing.view', 'billing.refund'])).toEqual([
      ['Billing', '/i/admin/billing'],
    ]);
    // The audit log opens its area only while their flag is on.
    expect(titles(['settings.signup', 'audit.view'])).toEqual([]);
    expect(
      titles(['settings.signup', 'audit.view'], { includeMemberPolicies: true }),
    ).toEqual([['System', '/i/admin/settings/audit']]);
    expect(titles([])).toEqual([]);
    // Unknown access (the API could not answer) shows every area.
    expect(titles(null)).toHaveLength(6);
  });
});
