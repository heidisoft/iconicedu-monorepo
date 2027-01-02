import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import { LearningSpacesTable } from '@iconicedu/web/app/(app)/[orgSlug]/admin/classrooms/learning-spaces-table';
import type { AdminLearningSpaceRow } from '@iconicedu/web/lib/admin/learning-spaces';

vi.mock('next/navigation', () => ({
  usePathname: () => '/iconic-academy/admin/classrooms',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = () => undefined;
}

const baseRow: AdminLearningSpaceRow = {
  id: 'space-1',
  org_id: 'org-1',
  kind: 'small_group',
  status: 'active',
  title: 'Algebra Foundations',
  icon_key: 'book-open',
  subject: 'Math',
  description: 'Foundational algebra',
  created_at: '2025-01-01T00:00:00.000Z',
  created_by: null,
  updated_at: '2025-01-02T00:00:00.000Z',
  updated_by: 'profile-staff',
  archived_at: null,
  deleted_at: null,
  deleted_by: null,
  themeKey: 'teal',
  participantNames: ['Maya Johnson', 'Leo Carter'],
  participantDetails: [
    { id: 'profile-maya', displayName: 'Maya Johnson', kind: 'child', themeKey: 'rose' },
    { id: 'profile-leo', displayName: 'Leo Carter', kind: 'child', themeKey: 'sky' },
  ],
  primaryChannelId: 'channel-1',
  scheduleSummary: null,
  scheduleItems: null,
  updatedByDisplayName: 'Staff Admin',
};

describe('LearningSpacesTable', () => {
  it('identifies a classroom by subject, size, students and tutor', () => {
    render(
      <LearningSpacesTable
        rows={[
          {
            ...baseRow,
            status: 'paused',
            participantDetails: [
              ...baseRow.participantDetails,
              { id: 'profile-bar', displayName: 'Barbara Y', kind: 'educator' },
              { id: 'profile-mom', displayName: 'Ana Johnson', kind: 'guardian' },
            ],
          },
        ]}
        orgSlug="iconic-academy"
      />,
    );

    expect(screen.getByText('Algebra Foundations')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toBeInTheDocument();
    expect(screen.getByText('Math · Small group')).toBeInTheDocument();
    // Students are named; parents only stand in when no student is listed.
    expect(screen.getByText('Maya Johnson & Leo Carter')).toBeInTheDocument();
    expect(screen.queryByText(/Ana Johnson/, { selector: 'span.truncate' })).toBeNull();
    expect(screen.getByText('Barbara Y')).toBeInTheDocument();
  });

  it('names parents when a classroom lists no students', () => {
    render(
      <LearningSpacesTable
        rows={[
          {
            ...baseRow,
            participantDetails: [
              { id: 'profile-mom', displayName: 'Ana Johnson', kind: 'guardian' },
            ],
          },
        ]}
        orgSlug="iconic-academy"
      />,
    );

    expect(
      screen.getByText('Ana Johnson', { selector: 'span.truncate' }),
    ).toBeInTheDocument();
  });

  it('shows "No schedule" when scheduleItems is empty', () => {
    render(<LearningSpacesTable rows={[baseRow]} orgSlug="iconic-academy" />);
    expect(screen.getByText('No schedule')).toBeInTheDocument();
  });

  it('collapses extra schedules behind "+N more" and expands on click', async () => {
    const rowWithSchedules: AdminLearningSpaceRow = {
      ...baseRow,
      scheduleItems: [
        { kind: 'weekly', summary: 'Weekly · Mon · 9:00 AM – 10:00 AM' },
        { kind: 'weekly', summary: 'Weekly · Wed · 9:00 AM – 10:00 AM' },
        { kind: 'weekly', summary: 'Weekly · Fri · 9:00 AM – 10:00 AM' },
      ],
    };

    const user = userEvent.setup();
    render(<LearningSpacesTable rows={[rowWithSchedules]} orgSlug="iconic-academy" />);

    expect(screen.getByText('+1 more')).toBeInTheDocument();
    expect(screen.queryByText(/Fri/)).not.toBeInTheDocument();

    await user.click(screen.getByText('+1 more'));

    expect(screen.queryByText('+1 more')).not.toBeInTheDocument();
    expect(screen.getByText('Show less')).toBeInTheDocument();
  });

  it('shows Edit and puts the other row actions in the More menu', async () => {
    render(<LearningSpacesTable rows={[baseRow]} orgSlug="iconic-academy" />);
    expect(
      screen.queryByRole('columnheader', { name: 'Members' }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: 'Edit Algebra Foundations' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Archive Algebra Foundations' }),
    ).not.toBeInTheDocument();

    const more = screen.getByRole('button', {
      name: 'More actions for Algebra Foundations',
    });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    expect(await screen.findByRole('menuitem', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
  });

  it('hides the actions the caller may not take', () => {
    const { rerender } = render(
      <LearningSpacesTable
        rows={[baseRow]}
        orgSlug="iconic-academy"
        actions={{ create: false, update: false, archive: false, schedule: false }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Edit Algebra Foundations' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'More actions for Algebra Foundations' }),
    ).toBeNull();

    rerender(
      <LearningSpacesTable
        rows={[baseRow]}
        orgSlug="iconic-academy"
        actions={{ create: false, update: true, archive: false, schedule: false }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Edit Algebra Foundations' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'More actions for Algebra Foundations' }),
    ).toBeNull();
  });
});
