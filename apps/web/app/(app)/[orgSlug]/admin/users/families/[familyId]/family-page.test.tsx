import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AdminFamilyDetailVM } from '@iconicedu/shared-types';

import { FamilyPage } from './family-page';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const restore = vi.fn();
vi.mock('@iconicedu/web/lib/api/admin-families', () => ({
  adminFamiliesApi: {
    archive: vi.fn(),
    rename: vi.fn(),
    restore: (...args: unknown[]) => restore(...args),
  },
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => 'api' }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('@iconicedu/web/components/admin/dedicated-staff-editor', () => ({
  DedicatedStaffEditor: ({ target }: { target: { familyId: string } }) => (
    <p>Staff editor for {target.familyId}</p>
  ),
}));
vi.mock('@iconicedu/web/components/audit/audit-event-list', () => ({
  AuditEventList: ({ path }: { path: string }) => <p>History from {path}</p>,
}));

const family: AdminFamilyDetailVM = {
  familyId: 'family-1',
  displayName: 'Rivera family',
  guardians: [
    { id: 'g1', label: 'Ana Rivera', name: 'Ana Rivera', email: 'ana@example.test' },
  ],
  children: [{ id: 'c1', label: 'Maya Rivera' }],
  pendingInvites: [
    {
      id: 'i1',
      invitedEmail: 'grandma@example.test',
      invitedRole: 'guardian',
      status: 'pending',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ],
  familyLinkCount: 1,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  archivedAt: null,
  actions: { rename: true, archive: true },
  links: [{ guardianId: 'g1', childId: 'c1', relation: 'legal_guardian' }],
  billing: {
    activeClasses: 2,
    pausedClasses: 1,
    unpaidBills: 1,
    nextDueDate: '2027-01-15',
  },
};

function renderPage(overrides: Partial<AdminFamilyDetailVM> = {}) {
  return render(
    <FamilyPage
      orgId="org-1"
      orgSlug="i"
      family={{ ...family, ...overrides }}
      listHref="/i/admin/users/families/mine"
      from="mine"
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/i/admin/users/families/family-1');
});

it('shows who is in the family, how they are linked, and its invites', () => {
  renderPage();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Rivera family');
  expect(screen.getByText('1 guardian · 1 child')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /My families/ })).toHaveAttribute(
    'href',
    '/i/admin/users/families/mine',
  );

  const guardians = screen.getByRole('region', { name: 'Guardians' });
  expect(guardians).toHaveTextContent('ana@example.test');
  expect(within(guardians).getByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    '/i/admin/users/g1',
  );
  expect(screen.getByRole('region', { name: 'Children' })).toHaveTextContent(
    'Legal guardian: Ana Rivera',
  );
  expect(screen.getByRole('region', { name: 'Invites' })).toHaveTextContent(
    'grandma@example.test',
  );
});

it('sums up billing for billing staff and links to the family in billing', () => {
  renderPage();
  const billing = screen.getByRole('region', { name: 'Billing' });
  expect(billing).toHaveTextContent('2 active classes · 1 paused class');
  expect(billing).toHaveTextContent('1 unpaid bill, next due');
  expect(within(billing).getByRole('link', { name: 'Open billing' })).toHaveAttribute(
    'href',
    '/i/admin/billing/families?family=family-1',
  );
});

it('leaves billing out for a reader without billing.view', () => {
  renderPage({ billing: null });
  expect(screen.queryByRole('region', { name: 'Billing' })).not.toBeInTheDocument();
});

it('offers only the actions the reader may use', () => {
  renderPage({ actions: { rename: true, archive: false } });
  expect(screen.getByRole('button', { name: /Rename/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Archive/ })).not.toBeInTheDocument();
});

it('restores an archived family and refreshes the page', async () => {
  restore.mockResolvedValue({});
  const user = userEvent.setup();
  renderPage({ archivedAt: '2026-12-20T10:00:00Z' });
  expect(screen.getByText(/^Archived/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /Restore/ }));
  expect(restore).toHaveBeenCalledWith('api', 'org-1', 'family-1');
  expect(refresh).toHaveBeenCalled();
});

it('edits the lead and team of an active family only', async () => {
  const user = userEvent.setup();
  const { unmount } = renderPage();
  await user.click(screen.getByRole('tab', { name: /Lead and team/ }));
  expect(screen.getByText('Staff editor for family-1')).toBeInTheDocument();
  unmount();

  renderPage({ archivedAt: '2026-12-20T10:00:00Z' });
  await user.click(screen.getByRole('tab', { name: /Lead and team/ }));
  expect(
    screen.getByText('Restore this family to change its lead and team.'),
  ).toBeInTheDocument();
});

it('shows the family history', async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole('tab', { name: /History/ }));
  expect(
    screen.getByText('History from /audit/org-1/history/family/family-1'),
  ).toBeInTheDocument();
});
