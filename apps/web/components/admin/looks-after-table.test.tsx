import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { StaffAssignedWorkVM } from '@iconicedu/shared-types';

import { LooksAfterTable, looksAfterItems } from './looks-after-table';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@iconicedu/web/components/admin/dedicated-staff-editor', () => ({
  DedicatedStaffEditor: ({
    target,
    onSaved,
  }: {
    target: { familyId?: string; learningSpaceId?: string };
    onSaved: () => void;
  }) => (
    <button onClick={onSaved}>
      Save staff for {target.familyId ?? target.learningSpaceId}
    </button>
  ),
}));

const work: StaffAssignedWorkVM = {
  away: [],
  canAssign: true,
  families: [
    {
      familyId: 'f1',
      displayName: 'Rivera family',
      role: 'team',
      guardians: [{ accountId: 'g1', displayName: 'Ana Rivera' }],
    },
    { familyId: 'f2', displayName: 'Adams family', role: 'lead', guardians: [] },
  ],
  classrooms: [
    {
      learningSpaceId: 'c1',
      title: 'Maya — Algebra',
      subject: 'Maths',
      role: 'team',
      channelId: 'ch1',
      teams: ['North pod'],
    },
  ],
};

it('lists families and classrooms in one table, leads first', () => {
  expect(looksAfterItems(work, 'i').map((item) => item.name)).toEqual([
    'Adams family',
    'Maya — Algebra',
    'Rivera family',
  ]);
  render(<LooksAfterTable work={work} orgId="o" orgSlug="i" />);
  expect(screen.getByRole('heading', { name: /Looks after \(3\)/ })).toHaveTextContent(
    '1 as lead',
  );
  const table = within(screen.getByRole('table', { name: 'Looks after' }));
  expect(table.getByRole('link', { name: 'Rivera family' })).toHaveAttribute(
    'href',
    '/i/admin/users/families/f1',
  );
  expect(table.getByRole('link', { name: 'Maya — Algebra' })).toHaveAttribute(
    'href',
    '/i/admin/classrooms/c1',
  );
  expect(table.getByText('Maths · Through North pod')).toBeInTheDocument();
});

it('filters by kind', async () => {
  const user = userEvent.setup();
  render(<LooksAfterTable work={work} orgId="o" orgSlug="i" />);
  await user.click(screen.getByRole('button', { name: /Filters/ }));
  await user.click(await screen.findByRole('button', { name: 'All' }));
  await user.click(await screen.findByRole('option', { name: /Classrooms/ }));
  const table = within(screen.getByRole('table', { name: 'Looks after' }));
  expect(table.queryByText('Rivera family')).toBeNull();
  expect(table.getByText('Maya — Algebra')).toBeInTheDocument();
});

it('changes who looks after a row, then refreshes', async () => {
  const user = userEvent.setup();
  render(<LooksAfterTable work={work} orgId="o" orgSlug="i" />);
  await user.click(
    screen.getByRole('button', { name: 'More actions for Rivera family' }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Change lead and team' }));
  await user.click(await screen.findByRole('button', { name: 'Save staff for f1' }));
  expect(refresh).toHaveBeenCalled();
});

it('offers no change to a reader who may not assign staff', () => {
  render(<LooksAfterTable work={{ ...work, canAssign: false }} orgId="o" orgSlug="i" />);
  expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
});
