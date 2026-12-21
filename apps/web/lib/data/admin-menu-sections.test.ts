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
      ['Reports', '/iconic-academy/admin/reports'],
      ['Settings', '/iconic-academy/admin/settings/general'],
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
    expect(byTitle('Settings')?.activePaths).toEqual(['/iconic-academy/admin/settings']);
    expect(byTitle('System')?.activePaths).toEqual([
      '/iconic-academy/admin/activity',
      '/iconic-academy/admin/tools',
      '/iconic-academy/admin/settings/activity',
      '/iconic-academy/admin/settings/audit',
      '/iconic-academy/admin/settings/conversation-audit',
    ]);
  });

  it('opens System on the audit screen for someone who may only audit', () => {
    const urls = (includeConversationAudit: boolean) =>
      buildAdminMenuSections('/iconic-academy', {
        includeConversationAudit,
        can: (permission) => permission === 'messages.audit',
      }).map(({ url }) => url);
    expect(urls(true)).toEqual(['/iconic-academy/admin/settings/conversation-audit']);
    expect(urls(false)).toEqual([]);
  });

  it('adds the support queue for those who answer support, when it is on', () => {
    const titles = (options: Parameters<typeof buildAdminMenuSections>[1]) =>
      buildAdminMenuSections('/acme', options).map((section) => section.title);
    expect(titles({ includeModeration: false })).not.toContain('Reported messages');
    expect(
      titles({ includeModeration: true, can: adminPermissionCheck(['users.view']) }),
    ).not.toContain('Reported messages');
    for (const permission of ['messages.moderate', 'support.confidential'] as const) {
      expect(
        titles({ includeModeration: true, can: adminPermissionCheck([permission]) }),
      ).toContain('Reported messages');
    }
    expect(titles({ includeSupportQueue: false })).not.toContain('Support queue');
    expect(
      titles({ includeSupportQueue: true, can: adminPermissionCheck(['users.view']) }),
    ).not.toContain('Support queue');
    const sections = buildAdminMenuSections('/acme', {
      includeSupportQueue: true,
      can: adminPermissionCheck(['support.answer']),
    });
    expect(sections).toEqual([
      { title: 'Support queue', iconKey: 'support', url: '/acme/admin/support' },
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

  it('lists reports for people whose role opens them', () => {
    const titles = (permissions: string[]) =>
      buildAdminMenuSections('/i', {
        can: adminPermissionCheck(permissions as never),
      }).map(({ title, url }) => [title, url]);
    // A role can be for reports and nothing else.
    expect(titles(['reports.view', 'reports.people'])).toEqual([
      ['Reports', '/i/admin/reports'],
    ]);
    expect(titles(['billing.view'])).toEqual([]);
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
      ['System', '/i/admin/tools'],
    ]);
    // An action alone opens nothing: each area needs its view permission.
    expect(titles(['users.invite', 'channels.create'])).toEqual([]);
    // Billing needs billing view; payment settings needs its own permission.
    expect(titles(['billing.view', 'billing.settings'])).toEqual([
      ['Billing', '/i/admin/billing'],
      ['Settings', '/i/admin/settings/payments'],
    ]);
    expect(titles(['billing.view', 'billing.refund'])).toEqual([
      ['Billing', '/i/admin/billing'],
    ]);
    // Sign-up rules and the audit log open their area only while their flag is on.
    expect(titles(['settings.signup', 'audit.view'])).toEqual([]);
    expect(
      titles(['settings.signup', 'audit.view'], { includeMemberPolicies: true }),
    ).toEqual([
      ['Settings', '/i/admin/settings/signup'],
      ['System', '/i/admin/settings/audit'],
    ]);
    expect(titles([])).toEqual([]);
    // Unknown access (the API could not answer) shows every area.
    expect(titles(null)).toHaveLength(8);
  });
});
