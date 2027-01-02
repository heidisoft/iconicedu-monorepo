// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MyAssignedWorkVM } from '@iconicedu/shared-types';
import { StaffHomeAssignedWork } from '@iconicedu/web/app/(app)/[orgSlug]/staff-home/staff-home-assigned-work';
import { StaffLeadCell } from './staff-lead-cell';

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const family = (id: string) => ({
  familyId: id,
  displayName: `Family ${id}`,
  role: 'lead' as const,
  guardians: [{ accountId: `parent-${id}`, displayName: 'Ana' }],
});
const work: MyAssignedWorkVM = {
  families: ['1', '2', '3', '4', '5', '6'].map(family),
  classrooms: [
    {
      learningSpaceId: 'l1',
      title: 'Algebra',
      subject: 'Math',
      role: 'team',
      channelId: 'c1',
      teams: ['Maths support'],
    },
    {
      learningSpaceId: 'l2',
      title: 'Private class',
      subject: null,
      role: 'team',
      channelId: null,
      teams: [],
    },
  ],
  openRequests: 2,
  away: [],
  canAssign: false,
};

it('opens each family and classroom from Home, and the full list', () => {
  render(<StaffHomeAssignedWork work={work} orgId="o" orgSlug="i" />);
  const families = within(screen.getByRole('region', { name: 'Families' }));
  expect(families.getByRole('link', { name: /Family 1/ })).toHaveAttribute(
    'href',
    '/i/admin/users/parent-1',
  );
  expect(families.queryByText('Family 6')).toBeNull();
  expect(families.getByRole('link', { name: 'See all 6' })).toHaveAttribute(
    'href',
    '/i/admin/users/families/mine',
  );
  expect(screen.getByRole('link', { name: /Algebra/ })).toHaveAttribute(
    'href',
    '/i/s/c1',
  );
  // They can't open this one's conversation.
  expect(screen.getByText('Private class').closest('a')).toBeNull();
  // A classroom looked after through a staff team says which.
  expect(screen.getByText('Math · Through Maths support')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '2 open support requests' })).toHaveAttribute(
    'href',
    '/i/admin/support?view=mine',
  );
});

it('leaves out a list the role can’t see, and the card when nothing is assigned', () => {
  const { rerender, container } = render(
    <StaffHomeAssignedWork work={{ ...work, families: null }} orgId="o" orgSlug="i" />,
  );
  expect(screen.queryByRole('region', { name: 'Families' })).toBeNull();
  rerender(
    <StaffHomeAssignedWork
      work={{ ...work, families: [], classrooms: [], openRequests: 0 }}
      orgId="o"
      orgSlug="i"
    />,
  );
  expect(container).toBeEmptyDOMElement();
  rerender(<StaffHomeAssignedWork work={null} orgId="o" orgSlug="i" />);
  expect(screen.getByRole('status')).toHaveTextContent('could not be loaded');
});

it('tells no lead, a lead who can’t act, and unknown apart', () => {
  const lead = {
    profileId: 'p',
    displayName: 'Sam',
    avatarUrl: null,
    active: false,
    awayUntil: null,
  };
  const { rerender } = render(<StaffLeadCell staff={null} />);
  expect(screen.getByText('No lead')).toBeVisible();
  rerender(<StaffLeadCell staff={{ targetId: 't', lead, mine: 'team' }} />);
  expect(screen.getByText('Sam')).toBeVisible();
  expect(screen.getByText('Can’t act now')).toBeVisible();
  expect(screen.getByText('On your team')).toBeVisible();
  rerender(
    <StaffLeadCell
      staff={{
        targetId: 't',
        lead: { ...lead, active: true, awayUntil: '2027-01-02' },
        mine: null,
      }}
    />,
  );
  expect(screen.getByText('Away until Jan 2, 2027')).toBeVisible();
  rerender(<StaffLeadCell staff={undefined} />);
  expect(screen.queryByText('No lead')).toBeNull();
});
