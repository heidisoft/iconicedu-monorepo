import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { adminPermissionCheck } from '@iconicedu/web/lib/admin/admin-permissions';

import {
  BILLING_OPERATION_GROUPS,
  billingSectionHeading,
  billingSectionHref,
  resolveBillingSection,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/billing/billing-sections';
import { channelEditorListView } from '@iconicedu/web/app/(app)/[orgSlug]/admin/channels/channel-views';
import { classroomEditHref } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/classroom-views';
import {
  editorListView,
  userEditHref,
  userListHref,
  userViewForKind,
} from '@iconicedu/web/app/(app)/[orgSlug]/admin/users/user-views';
import {
  AdminAreaMenu,
  AdminMenuProvider,
  buildAdminAreaGroups,
  findAdminMenuPage,
  type AdminArea,
  type AdminMenuOptions,
} from './admin-area-menu';

const { pathname } = vi.hoisted(() => ({ pathname: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: pathname }));

const OPTIONS: AdminMenuOptions = {
  basePath: '/i',
  payments: true,
  billingOperations: true,
};

function renderMenu(area: AdminArea, options = OPTIONS, activeId?: string) {
  render(
    <AdminMenuProvider value={options}>
      <AdminAreaMenu area={area} activeId={activeId} />
    </AdminMenuProvider>,
  );
}

beforeEach(() => pathname.mockReturnValue('/i/admin'));

it('lists every billing operations section once, grouped by category', () => {
  const ids = BILLING_OPERATION_GROUPS.flatMap(({ sections }) =>
    sections.map(({ id }) => id),
  );
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toHaveLength(21);
  expect(resolveBillingSection('tutor-rates')).toBe('tutor-rates');
  expect(resolveBillingSection('nope')).toBe('overview');
  expect(billingSectionHeading('overview').title).toBe('Billing');
  expect(billingSectionHeading('tutor-rates').title).toBe('Rate approvals');
  expect(billingSectionHref('i', 'overview')).toBe('/i/admin/billing');
  expect(billingSectionHref('i', 'documents')).toBe('/i/admin/billing/documents');

  renderMenu('billing', OPTIONS, 'tutor-rates');
  const tutors = screen.getByRole('list', { name: 'Tutors' });
  expect(
    within(tutors).getByRole('link', { name: 'Rate approvals', current: 'page' }),
  ).toHaveAttribute('href', '/i/admin/billing/tutor-rates');
  expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
    'href',
    '/i/admin/billing',
  );
});

it('lists only the billing sections the person may use', () => {
  const sections = (permissions: AdminMenuOptions['permissions']) =>
    buildAdminAreaGroups('billing', { ...OPTIONS, permissions }).map(
      ({ label, items }) => [label, items.map(({ id }) => id)],
    );
  expect(sections(['billing.view'])).toEqual([
    ['Daily', ['overview', 'exceptions', 'past-due']],
    ['Families', ['families', 'documents', 'payments']],
    ['Month end', ['payouts', 'reports']],
    // ADR-040 §7: tutor earnings in four sections.
    [
      'Tutors',
      ['tutor-earnings', 'tutor-cover-ups', 'tutor-payouts', 'tutor-margin', 'proposals'],
    ],
  ]);
  expect(sections(['billing.view', 'billing.refund', 'billing.close'])).toEqual([
    ['Daily', ['overview', 'exceptions', 'past-due']],
    ['Families', ['families', 'documents', 'payments', 'refunds']],
    ['Month end', ['review', 'payouts', 'reports']],
    [
      'Tutors',
      [
        'tutor-rates',
        'tutor-earnings',
        'tutor-cover-ups',
        'tutor-payouts',
        'tutor-margin',
        'proposals',
      ],
    ],
  ]);
  const can = adminPermissionCheck(['billing.view']);
  // A section the caller may not use opens the overview instead.
  expect(resolveBillingSection('refunds', can)).toBe('overview');
  expect(resolveBillingSection('reports', can)).toBe('reports');
});

it('shows only Deliveries to assessments from a team (ADR-037)', () => {
  const ids = (rolePermissions: AdminMenuOptions['rolePermissions']) =>
    buildAdminAreaGroups('assessments', {
      ...OPTIONS,
      permissions: ['assessments.view'],
      rolePermissions,
    }).flatMap(({ items }) => items.map(({ id }) => id));
  expect(ids([])).toEqual(['deliveries']);
  expect(ids(['assessments.view'])).toEqual([
    'overview',
    'curriculum',
    'items',
    'tests',
    'deliveries',
  ]);
});

it('opens only Families and Refunds to billing from a team (ADR-037)', () => {
  // The menu passes the role's permissions apart from those a team adds.
  expect(
    buildAdminAreaGroups('billing', {
      ...OPTIONS,
      permissions: ['billing.view', 'billing.operate', 'billing.refund'],
      rolePermissions: [],
    }).map(({ label, items }) => [label, items.map(({ id }) => id)]),
  ).toEqual([['Families', ['families', 'refunds']]]);
  const role = adminPermissionCheck([]);
  const team = adminPermissionCheck(['billing.view']);
  expect(resolveBillingSection('reports', role, team)).toBe('families');
  expect(resolveBillingSection(undefined, role, team)).toBe('families');
  expect(resolveBillingSection('families', role, team)).toBe('families');
  // With billing from the role, the overview stays the start.
  expect(
    resolveBillingSection('nope', adminPermissionCheck(['billing.view']), team),
  ).toBe('overview');
});

it('lists only the reports the person may open, and learning only with assessments', () => {
  const ids = (
    permissions: AdminMenuOptions['permissions'],
    extra: Partial<AdminMenuOptions> = {},
  ) =>
    buildAdminAreaGroups('reports', { ...OPTIONS, ...extra, permissions }).flatMap(
      ({ items }) => items.map(({ id }) => id),
    );
  expect(ids(['reports.view', 'reports.sessions'])).toEqual(['overview', 'sessions']);
  expect(ids(['reports.view', 'reports.learning'])).toEqual(['overview']);
  expect(ids(['reports.view', 'reports.learning'], { assessments: true })).toEqual([
    'overview',
    'learning',
  ]);
});

it('marks the link for the current page, preferring the longest matching path', () => {
  pathname.mockReturnValue('/i/admin/users/families');
  renderMenu('users');
  expect(
    screen.getByRole('link', { name: 'Manage families', current: 'page' }),
  ).toBeVisible();
  expect(screen.getByRole('link', { name: 'All users' })).not.toHaveAttribute(
    'aria-current',
  );
});

it('marks the overview on a job page only when no job link matches', () => {
  pathname.mockReturnValue('/i/admin/activity/session-reminder');
  renderMenu('system');
  expect(
    screen.getByRole('link', { name: 'Session reminders', current: 'page' }),
  ).toHaveAttribute('href', '/i/admin/activity/session-reminder');
  expect(screen.getByRole('link', { name: 'Job activity' })).not.toHaveAttribute(
    'aria-current',
  );
});

it('folds payment settings into the Settings menu and follows the flags', () => {
  const groups = buildAdminAreaGroups('settings', OPTIONS);
  expect(groups.map(({ label }) => label)).toEqual(['Organization', 'Payments']);
  const payments = groups[1]!.items;
  expect(payments[0]).toMatchObject({
    label: 'Payment methods',
    href: '/i/admin/settings/payments',
  });
  expect(payments.find(({ id }) => id === 'tax')?.href).toBe(
    '/i/admin/settings/payments/tax',
  );
  // Billing lives in the main admin menu, not under Settings.
  expect(payments.at(-1)).toMatchObject({ id: 'audit', label: 'Audit log' });
  expect(payments.some(({ label }) => label === 'Billing')).toBe(false);

  const withoutBooking = buildAdminAreaGroups('settings', {
    ...OPTIONS,
    billingOperations: false,
  });
  expect(withoutBooking[1]!.items.map(({ id }) => id)).toEqual(['methods', 'audit']);

  // ADR-040 §6: no Card fees page; ADR-035: the Currencies page.
  expect(payments.find(({ id }) => id === 'card-fees')).toBeUndefined();
  expect(payments.find(({ id }) => id === 'currencies')).toMatchObject({
    label: 'Currencies',
    href: '/i/admin/settings/payments/currencies',
  });

  const withoutPayments = buildAdminAreaGroups('settings', {
    ...OPTIONS,
    payments: false,
  });
  expect(withoutPayments.map(({ label }) => label)).toEqual(['Organization']);
});

it('keeps only the settings pages the person may use', () => {
  const ids = (permissions: AdminMenuOptions['permissions']) =>
    buildAdminAreaGroups('settings', { ...OPTIONS, permissions }).map(
      ({ label, items }) => [label, items.map(({ id }) => id)],
    );
  expect(ids(['roles.manage'])).toEqual([['Organization', ['roles']]]);
  expect(
    ids([
      'settings.general',
      'settings.subjects',
      'settings.messaging',
      'settings.activity',
      'settings.tools',
    ]),
  ).toEqual([
    ['Organization', ['general', 'add-ons', 'subjects', 'classrooms', 'messaging']],
  ]);
  // Each settings page has its own permission.
  expect(ids(['settings.subjects', 'settings.tools'])).toEqual([
    ['Organization', ['subjects']],
  ]);
  expect(ids(['billing.settings'])[0]![0]).toBe('Payments');
  expect(ids(['billing.view', 'billing.refund'])).toEqual([]);
  expect(ids(null).map(([label]) => label)).toEqual(['Organization', 'Payments']);
});

it('gathers jobs, tools, activity controls and the admin audit log under System', () => {
  const ids = (permissions: AdminMenuOptions['permissions'], memberPolicies = true) =>
    buildAdminAreaGroups('system', { ...OPTIONS, memberPolicies, permissions }).map(
      ({ label, items }) => [label, items.map(({ id }) => id)],
    );
  expect(ids(null)).toEqual([
    ['Jobs', ['overview', 'tools']],
    ['Activity feed', ['activity-generate', 'activity-project', 'activity-controls']],
    ['Notifications', ['notification-prepare', 'notification-deliver']],
    ['Sessions', ['reminder-reconcile', 'session-reminder', 'session-completion-check']],
    ['Records', ['org-audit']],
  ]);
  // Each page keeps its own permission, and the audit log its flag.
  expect(ids(['settings.tools', 'settings.activity'])).toEqual([
    ['Jobs', ['tools']],
    ['Activity feed', ['activity-controls']],
  ]);
  expect(ids(['audit.view'])).toEqual([['Records', ['org-audit']]]);
  expect(ids(['audit.view'], false)).toEqual([]);
  // Auditing direct messages moved to Channels.
  expect(ids(['messages.audit'])).toEqual([]);
});

it('adds sign-up rules only when member rules are on', () => {
  const ids = (memberPolicies: boolean) =>
    buildAdminAreaGroups('settings', {
      ...OPTIONS,
      memberPolicies,
      permissions: ['settings.signup', 'audit.view', 'roles.manage'],
    }).map(({ label, items }) => [label, items.map(({ id }) => id)]);
  expect(ids(false)).toEqual([['Organization', ['roles']]]);
  expect(ids(true)).toEqual([['Organization', ['signup', 'roles']]]);
});

it('renders nothing outside the org layout that provides the menu options', () => {
  const { container } = render(<AdminAreaMenu area="settings" />);
  expect(container).toBeEmptyDOMElement();
});

it('lists the user views, grouped by people and status, beside families and staffing', () => {
  const groups = buildAdminAreaGroups('users', OPTIONS);
  expect(groups.map(({ label }) => label)).toEqual([
    'People',
    'Status',
    'Families',
    'Staffing',
  ]);
  expect(groups[0]!.items.map(({ label, href }) => [label, href])).toEqual([
    ['All users', '/i/admin/users'],
    ['Parents', '/i/admin/users/parents'],
    ['Students', '/i/admin/users/students'],
    ['Tutors', '/i/admin/users/tutors'],
    ['Staff', '/i/admin/users/staff'],
  ]);
  expect(groups[1]!.items.map(({ id }) => id)).toEqual(['pending', 'archived']);
});

it('hides what an add-on brings while the organization has it off', () => {
  const none: AdminMenuOptions = { ...OPTIONS, addOns: [] };
  const hrefs = (area: AdminArea, options: AdminMenuOptions) =>
    buildAdminAreaGroups(area, options).flatMap((g) => g.items.map((i) => i.href));

  expect(hrefs('users', OPTIONS)).toContain('/i/admin/users/teams');
  expect(hrefs('users', none)).not.toContain('/i/admin/users/teams');
  expect(hrefs('users', none)).not.toContain('/i/admin/users/families/mine');
  expect(hrefs('channels', OPTIONS)).toContain('/i/admin/community');
  expect(hrefs('channels', none)).not.toContain('/i/admin/community');
  // Switched on, each comes back.
  expect(hrefs('channels', { ...OPTIONS, addOns: ['community_channels'] })).toContain(
    '/i/admin/community',
  );
});

it('highlights the People list a person belongs to on their edit page', () => {
  expect(userViewForKind('educator')).toBe('tutors');
  expect(userViewForKind('guardian')).toBe('parents');
  expect(userViewForKind('child')).toBe('students');
  expect(userViewForKind('staff')).toBe('staff');
  expect(userViewForKind(null)).toBe('all');
});

it('returns the editor to the list it was opened from', () => {
  // Opened from All users, a staff member's editor still goes back to All users.
  expect(userEditHref('acme', 'acc-1', 'all')).toBe('/acme/admin/users/acc-1?from=all');
  expect(editorListView('all', 'staff')).toBe('all');
  expect(editorListView('pending', 'educator')).toBe('pending');
  // A direct link (or an unknown view) falls back to the person's People list.
  expect(editorListView(undefined, 'staff')).toBe('staff');
  expect(editorListView('bogus', 'child')).toBe('students');
  expect(userListHref('acme', 'all')).toBe('/acme/admin/users');
  expect(userListHref('acme', 'tutors')).toBe('/acme/admin/users/tutors');
});

it('lists classroom status views and completed sessions', () => {
  const groups = buildAdminAreaGroups('classrooms', OPTIONS);
  expect(groups.map((g) => g.label)).toEqual(['Classrooms', 'Status', 'Sessions']);
  expect(groups[1].items.map((i) => i.href)).toEqual([
    '/i/admin/classrooms/active',
    '/i/admin/classrooms/paused',
    '/i/admin/classrooms/archived',
  ]);
  expect(classroomEditHref('acme', 'cls-1', 'all')).toBe(
    '/acme/admin/classrooms/cls-1?from=all',
  );
});

it('lists channel type views and returns the editor to its list', () => {
  const groups = buildAdminAreaGroups('channels', OPTIONS);
  expect(groups.map((g) => g.label)).toEqual([
    'Conversations',
    'Safety & support',
    'Type',
    'Purpose',
    'Status',
  ]);
  expect(groups.flatMap((g) => g.items.map((i) => i.href))).toEqual([
    '/i/admin/channels',
    '/i/admin/support',
    '/i/admin/moderation',
    '/i/admin/community',
    '/i/admin/settings/conversation-audit',
    '/i/admin/channels/channels',
    '/i/admin/channels/group-dms',
    '/i/admin/channels/dms',
    '/i/admin/channels/classrooms',
    '/i/admin/channels/announcements',
    '/i/admin/channels/support',
    '/i/admin/channels/class-requests',
    '/i/admin/channels/general',
    '/i/admin/channels/archived',
  ]);
  expect(channelEditorListView('all', 'dm')).toBe('all');
  expect(channelEditorListView(undefined, 'group_dm')).toBe('group-dms');
  expect(channelEditorListView('toString', 'channel')).toBe('channels');
});

it('puts support, reports, community and auditing beside the channel lists', () => {
  const groups = buildAdminAreaGroups('channels', OPTIONS);
  expect(groups.map((g) => g.label)).toEqual([
    'Conversations',
    'Safety & support',
    'Type',
    'Purpose',
    'Status',
  ]);
  expect(groups[1].items.map(({ label, href }) => [label, href])).toEqual([
    ['Support queue', '/i/admin/support'],
    ['Reported messages', '/i/admin/moderation'],
    ['Community', '/i/admin/community'],
    ['Audit direct messages', '/i/admin/settings/conversation-audit'],
  ]);
});

it('gives a moderator without channel lists only their safety pages', () => {
  const ids = (permissions: AdminMenuOptions['permissions']) =>
    buildAdminAreaGroups('channels', { ...OPTIONS, permissions }).map(
      ({ label, items }) => [label, items.map(({ id }) => id)],
    );
  expect(ids(['messages.moderate'])).toEqual([['Safety & support', ['moderation']]]);
  expect(ids(['support.answer', 'community.moderate'])).toEqual([
    ['Safety & support', ['support', 'community']],
  ]);
  expect(ids(['support.answer'])).toEqual([['Safety & support', ['support']]]);
});

it('marks the support queue on a support request page', () => {
  pathname.mockReturnValue('/i/admin/support/request-1');
  renderMenu('channels', OPTIONS, 'support');
  expect(screen.getByRole('link', { name: 'Support queue' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

it('lists the dedicated staff views', () => {
  const ids = (area: AdminArea) =>
    buildAdminAreaGroups(area, OPTIONS).flatMap(({ items }) =>
      items.map(({ href }) => href),
    );
  for (const [area, path] of [
    ['users', '/i/admin/users/families'],
    ['classrooms', '/i/admin/classrooms'],
  ] as const) {
    expect(ids(area)).toEqual(
      expect.arrayContaining([`${path}/mine`, `${path}/needs-lead`]),
    );
  }
  // Staff teams (ADR-036) are part of dedicated staff, one sub-page each (ADR-040 §2).
  expect(ids('users')).toEqual(
    expect.arrayContaining([
      '/i/admin/users/teams',
      '/i/admin/users/teams/support-routing',
      '/i/admin/users/teams/newcomers',
    ]),
  );
});

it.each([
  'users',
  'classrooms',
  'assessments',
  'channels',
  'billing',
  'reports',
  'settings',
  'system',
] as const)('finds the icon of every %s page from its address', (area) => {
  const options = { ...OPTIONS, memberPolicies: true, assessments: true };
  const pages = buildAdminAreaGroups(area, options).flatMap(({ items }) => items);
  expect(pages).not.toHaveLength(0);
  for (const { id, href, icon } of pages) {
    expect(findAdminMenuPage(options, href)).toEqual({ key: `${area}:${id}`, icon });
  }
});
