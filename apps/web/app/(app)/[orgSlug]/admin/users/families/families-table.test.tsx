import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import type { AdminFamilyRow } from '@iconicedu/web/lib/admin/families';
import { FamiliesTable } from './families-table';

const row: AdminFamilyRow = {
  familyId: 'family-1',
  displayName: 'Rivera family',
  guardians: [{ id: 'g1', label: 'Guardian', name: 'Ana Rivera' }],
  children: [{ id: 'c1', label: 'Child', name: 'Maya Rivera' }],
  pendingInvites: [
    {
      id: 'i1',
      invitedEmail: 'grandma@example.test',
      invitedRole: 'guardian',
      status: 'pending',
      createdAt: '2026-12-01T00:00:00Z',
    },
  ],
  familyLinkCount: 2,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  archivedAt: null,
  actions: { rename: true, archive: true },
};

it('lists each family as a table row with its people in columns', () => {
  render(<FamiliesTable rows={[row]} />);

  const table = screen.getByRole('table', { name: 'Families' });
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent),
  ).toEqual(['Family', 'Guardians', 'Children', 'Members', 'Pending invites']);

  const familyRow = within(table).getAllByRole('row')[1]!;
  const cells = within(familyRow).getAllByRole('cell');
  expect(cells[0]).toHaveTextContent('Rivera family');
  expect(cells[1]).toHaveTextContent('Ana Rivera');
  expect(cells[2]).toHaveTextContent('Maya Rivera');
  expect(cells[3]).toHaveTextContent('2');
  expect(cells[4]).toHaveTextContent('grandma@example.test');
  expect(cells[4]).toHaveTextContent('pending');
});

it('says when there are no families', () => {
  render(<FamiliesTable rows={[]} />);
  expect(screen.getByText('No families found.')).toBeInTheDocument();
});

it('renames from the row, and offers lead, team and archive in its menu', async () => {
  const user = userEvent.setup();
  const onOpenStaff = vi.fn();
  const onRename = vi.fn();
  const onArchive = vi.fn();
  render(
    <FamiliesTable
      rows={[row]}
      onOpenStaff={onOpenStaff}
      onRename={onRename}
      onArchive={onArchive}
      onRestore={vi.fn()}
    />,
  );
  expect(screen.getByRole('columnheader', { name: 'Lead' })).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Edit Rivera family' }));
  expect(onRename).toHaveBeenCalledWith(row);

  await user.click(
    screen.getByRole('button', { name: 'More actions for Rivera family' }),
  );
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'Change lead and team',
    'Archive',
  ]);
  await user.click(screen.getByRole('menuitem', { name: 'Archive' }));
  expect(onArchive).toHaveBeenCalledWith(row);
});

it('offers only what the reader may do', () => {
  render(
    <FamiliesTable
      rows={[{ ...row, actions: { rename: false, archive: false } }]}
      onRename={vi.fn()}
      onArchive={vi.fn()}
      onRestore={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
});

it('shows when an archived family was archived, and offers only Restore', async () => {
  const user = userEvent.setup();
  const onRestore = vi.fn();
  const archived = { ...row, archivedAt: '2026-12-20T10:00:00Z' };
  render(
    <FamiliesTable
      rows={[archived]}
      onOpenStaff={vi.fn()}
      onArchive={vi.fn()}
      onRestore={onRestore}
    />,
  );
  expect(screen.getByText(/^Archived /)).toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'More actions for Rivera family' }),
  );
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'Restore',
  ]);
  await user.click(screen.getByRole('menuitem', { name: 'Restore' }));
  expect(onRestore).toHaveBeenCalledWith(archived);
});

it('links each family name to its page when given one', () => {
  render(<FamiliesTable rows={[row]} familyHref={(family) => `/f/${family.familyId}`} />);
  expect(screen.getByRole('link', { name: 'Rivera family' })).toHaveAttribute(
    'href',
    '/f/family-1',
  );
});
