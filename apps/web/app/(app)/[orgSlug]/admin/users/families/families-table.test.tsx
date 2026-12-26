import { render, screen, within } from '@testing-library/react';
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

it('opens a family’s dedicated staff, only when that is offered', async () => {
  const onOpenStaff = vi.fn();
  const { rerender } = render(<FamiliesTable rows={[row]} onOpenStaff={onOpenStaff} />);
  expect(screen.getByRole('columnheader', { name: 'Lead' })).toBeInTheDocument();
  screen.getByRole('button', { name: 'Dedicated staff of Rivera family' }).click();
  expect(onOpenStaff).toHaveBeenCalledWith(row);
  rerender(<FamiliesTable rows={[row]} />);
  expect(screen.queryByRole('button')).toBeNull();
});
