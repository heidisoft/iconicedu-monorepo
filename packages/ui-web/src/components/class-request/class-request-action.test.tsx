import React from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  ClassRequestAction,
  ClassRequestBookingProvider,
  type ClassRequestBooking,
  type ClassRequestRole,
} from './class-request-action';

const booking: ClassRequestBooking = {
  subjects: [{ subjectId: 'subject-math', name: 'Math' }],
  bookHref: (subjectId) => (subjectId ? `/acme/book?subject=${subjectId}` : '/acme/book'),
};

function renderAction(role: ClassRequestRole, value: ClassRequestBooking | null) {
  render(
    <ClassRequestBookingProvider value={value}>
      <ClassRequestAction
        orgSlug="acme"
        fallbackHref="/acme"
        canRequestClasses
        requestRole={role}
        requestableStudents={[{ profileId: 'kid-1', displayName: 'Ana' }]}
        subjectOptions={['Math', 'Science']}
        renderTrigger={({ openDialog }) => (
          <button type="button" onClick={openDialog}>
            Explore Classes
          </button>
        )}
      />
    </ClassRequestBookingProvider>,
  );
}

async function openSubjects() {
  await userEvent.click(screen.getByRole('button', { name: 'Explore Classes' }));
  // The second picker is the subject one (the first chooses students).
  await userEvent.click(screen.getAllByRole('combobox')[1]!);
  return screen.getByRole('listbox');
}

describe('ClassRequestAction', () => {
  beforeAll(() => {
    // The subject list (cmdk) scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('sends guardians to booking for subjects with tutors and requests the rest', async () => {
    renderAction('parents', booking);
    const subjects = await openSubjects();

    const bookLink = screen.getByRole('link', { name: 'Math' });
    expect(bookLink).toHaveAttribute('href', '/acme/book?subject=subject-math');
    expect(screen.getByText('Request another subject')).toBeTruthy();
    // A bookable subject is not offered as a request.
    expect(within(subjects).queryByText('Math')).toBeNull();
    expect(within(subjects).getByText('Science')).toBeTruthy();
    expect(within(subjects).getByText('Other')).toBeTruthy();
  });

  it('stays a request when nothing can be booked', async () => {
    renderAction('parents', null);
    const subjects = await openSubjects();

    expect(screen.queryByText('Book a class now')).toBeNull();
    expect(within(subjects).getByText('Math')).toBeTruthy();
  });

  it('keeps learners on the request, since only guardians book and pay', async () => {
    renderAction('students', booking);
    const subjects = await openSubjects();

    expect(screen.queryByRole('link', { name: 'Math' })).toBeNull();
    expect(within(subjects).getByText('Math')).toBeTruthy();
  });
});
