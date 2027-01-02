import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AdminFamilyDetailVM } from '@iconicedu/shared-types';

import { FamilyPage } from './family-page';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const restore = vi.fn();
const people = vi.hoisted(() => ({
  updatePerson: vi.fn(),
  addPeople: vi.fn(),
  removePerson: vi.fn(),
  setRelation: vi.fn(),
  searchPeople: vi.fn(),
}));
vi.mock('@iconicedu/web/lib/api/admin-families', () => ({
  adminFamiliesApi: {
    ...people,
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
  people: [
    {
      accountId: 'g1',
      role: 'guardian',
      displayName: 'Ana Rivera',
      firstName: 'Ana',
      lastName: 'Rivera',
      email: 'ana@example.test',
      phoneE164: null,
      gradeLevel: null,
      signsIn: true,
    },
    {
      accountId: 'c1',
      role: 'child',
      displayName: 'Maya Rivera',
      firstName: 'Maya',
      lastName: 'Rivera',
      email: null,
      phoneE164: null,
      gradeLevel: 'grade_3',
      signsIn: false,
    },
  ],
  classes: [
    {
      classroomId: 'math',
      title: 'Math with Sam',
      learnerName: 'Maya Rivera',
      billingStatus: 'active',
      archived: false,
    },
  ],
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
  expect(
    screen.getByRole('combobox', { name: 'How Ana Rivera is related to Maya Rivera' }),
  ).toHaveValue('legal_guardian');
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

it('edits a person and sends only what changed', async () => {
  people.updatePerson.mockResolvedValue({ changed: true });
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole('button', { name: 'Edit Maya Rivera' }));
  const dialog = screen.getByRole('dialog');
  const save = within(dialog).getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  await user.clear(within(dialog).getByLabelText('First name'));
  await user.type(within(dialog).getByLabelText('First name'), 'Mia');
  await user.selectOptions(within(dialog).getByLabelText('Grade'), 'grade_4');
  await user.click(save);
  expect(people.updatePerson).toHaveBeenCalledWith('api', 'org-1', 'family-1', 'c1', {
    firstName: 'Mia',
    gradeLevel: 'grade_4',
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(refresh).toHaveBeenCalled();
});

it('keeps the email of someone who signs in with it', async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole('button', { name: 'Edit Ana Rivera' }));
  await user.clear(screen.getByLabelText(/^Email/));
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it('changes how two people are related, or unlinks them', async () => {
  people.setRelation.mockResolvedValue({ changed: true });
  const user = userEvent.setup();
  renderPage();
  const relation = screen.getByRole('combobox', {
    name: 'How Ana Rivera is related to Maya Rivera',
  });
  await user.selectOptions(relation, 'Caregiver');
  expect(people.setRelation).toHaveBeenLastCalledWith('api', 'org-1', 'family-1', {
    guardianId: 'g1',
    childId: 'c1',
    relation: 'caregiver',
  });
  await waitFor(() => expect(relation).toBeEnabled());
  await user.selectOptions(relation, 'Not linked');
  expect(people.setRelation).toHaveBeenLastCalledWith(
    'api',
    'org-1',
    'family-1',
    expect.objectContaining({ relation: null }),
  );
});

it('adds someone found by name, leaving out who is already here', async () => {
  people.searchPeople.mockResolvedValue({
    rows: [
      { id: 'g1', displayName: 'Ana Rivera', status: 'active' },
      {
        id: 'g2',
        displayName: 'Leo Rivera',
        email: 'leo@example.test',
        status: 'active',
      },
    ],
  });
  people.addPeople.mockResolvedValue({ changed: true });
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole('button', { name: 'Add guardian' }));
  const dialog = screen.getByRole('dialog');
  await user.click(await within(dialog).findByRole('radio', { name: /Leo Rivera/ }));
  expect(within(dialog).queryByRole('radio', { name: /Ana/ })).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Add' }));
  expect(people.addPeople).toHaveBeenCalledWith('api', 'org-1', 'family-1', {
    guardianId: 'g2',
    relation: 'guardian',
  });
});

it('asks for a guardian and a child when nobody is in the family', async () => {
  people.searchPeople.mockResolvedValue({ rows: [] });
  const user = userEvent.setup();
  renderPage({ guardians: [], children: [], links: [], people: [], classes: [] });
  await user.click(screen.getByRole('button', { name: 'Add child' }));
  expect(
    screen.getByRole('heading', { name: 'Add a guardian and a child' }),
  ).toBeInTheDocument();
  expect(await screen.findByText('No guardians found.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
});

it('asks before removing someone', async () => {
  people.removePerson.mockResolvedValue({ changed: true });
  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole('button', { name: 'Remove Ana Rivera' }));
  expect(people.removePerson).not.toHaveBeenCalled();
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }),
  );
  expect(people.removePerson).toHaveBeenCalledWith('api', 'org-1', 'family-1', 'g1');
});

it('links each class to its billing for billing staff', () => {
  const { unmount } = renderPage();
  const link = () => screen.getByRole('link', { name: 'Math with Sam' });
  expect(link()).toHaveAttribute('href', '/i/admin/classrooms/math?from=all&tab=billing');
  unmount();
  renderPage({ billing: null });
  expect(link()).toHaveAttribute('href', '/i/admin/classrooms/math?from=all');
});

it('shows people without edit controls to a reader who may not change them', () => {
  renderPage({ people: null });
  expect(
    screen.queryByRole('button', { name: /Edit|Remove|Add/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Children' })).toHaveTextContent(
    'Legal guardian: Ana Rivera',
  );
});
