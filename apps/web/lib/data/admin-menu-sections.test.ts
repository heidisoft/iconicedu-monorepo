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
    ]);
    // Channels stays lit on support, reports, community and auditing. The audit page's path
    // is longer than Settings', so the closest match picks Channels there.
    expect(byTitle('Channels')?.activePaths).toEqual([
      '/iconic-academy/admin/channels',
      '/iconic-academy/admin/support',
      '/iconic-academy/admin/moderation',
      '/iconic-academy/admin/community',
      '/iconic-academy/admin/settings/conversation-audit',
    ]);
  });

  it('keeps support, reports, community and auditing inside Channels, never as areas', () => {
    const titles = buildAdminMenuSections('/acme', {
      includeSupportQueue: true,
      includeModeration: true,
      includeCommunity: true,
      includeConversationAudit: true,
    }).map(({ title }) => title);
    for (const title of [
      'Support queue',
      'Reported messages',
      'Community',
      'Audit direct messages',
    ]) {
      expect(titles).not.toContain(title);
    }
    expect(titles).toContain('Channels');
  });

  it('opens Channels on the first safety page for someone without channel lists', () => {
    const channels = (
      permissions: Parameters<typeof adminPermissionCheck>[0],
      flags: Parameters<typeof buildAdminMenuSections>[1] = {},
    ) =>
      buildAdminMenuSections('/acme', {
        ...flags,
        can: adminPermissionCheck(permissions),
      }).map(({ title, url }) => [title, url]);
    const allOn = {
      includeSupportQueue: true,
      includeModeration: true,
      includeCommunity: true,
      includeConversationAudit: true,
    };
    expect(channels(['support.answer'], allOn)).toEqual([
      ['Channels', '/acme/admin/support'],
    ]);
    for (const permission of ['messages.moderate', 'support.confidential'] as const) {
      expect(channels([permission], allOn)).toEqual([
        ['Channels', '/acme/admin/moderation'],
      ]);
    }
    expect(channels(['community.moderate'], allOn)).toEqual([
      ['Channels', '/acme/admin/community'],
    ]);
    expect(channels(['messages.audit'], allOn)).toEqual([
      ['Channels', '/acme/admin/settings/conversation-audit'],
    ]);
    // Each page still needs its own flag.
    expect(channels(['support.answer', 'messages.audit'])).toEqual([]);
    // With channel lists, Channels always opens on them.
    expect(channels(['channels.view', 'support.answer'], allOn)).toEqual([
      ['Channels', '/acme/admin/channels'],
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
    // People and teaching come first: Users, Classrooms, then Assessments.
    expect(sections[2]).toMatchObject({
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
