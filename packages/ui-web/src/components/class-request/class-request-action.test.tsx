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

const booking: ClassRequestBooking = { bookPath: '/acme/book' };

function renderAction(role: ClassRequestRole, value: ClassRequestBooking | null) {
  render(
    <ClassRequestBookingProvider value={value}>
      <ClassRequestAction
        orgSlug="acme"
        fallbackHref="/acme/s"
        canRequestClasses
        requestRole={role}
        requestableStudents={[{ profileId: 'kid-1', displayName: 'Ana' }]}
        subjectOptions={['Math', 'Science']}
        renderTrigger={({ canRequestClasses, fallbackHref, openDialog }) =>
          canRequestClasses ? (
            <button type="button" onClick={openDialog}>
              Explore Classes
            </button>
          ) : (
            <a href={fallbackHref}>Explore Classes</a>
          )
        }
      />
    </ClassRequestBookingProvider>,
  );
}

describe('ClassRequestAction', () => {
  beforeAll(() => {
    // The subject list (cmdk) scrolls the active item into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('sends parents to booking, where classes are booked or requested', () => {
    renderAction('parents', booking);

    expect(screen.getByRole('link', { name: 'Explore Classes' })).toHaveAttribute(
      'href',
      '/acme/book',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives other roles their fallback link, without the request dialog', () => {
    renderAction('students', booking);

    expect(screen.getByRole('link', { name: 'Explore Classes' })).toHaveAttribute(
      'href',
      '/acme/s',
    );
  });

  it('keeps the request dialog when the organization has no booking', async () => {
    renderAction('parents', null);
    await userEvent.click(screen.getByRole('button', { name: 'Explore Classes' }));
    // The second picker is the subject one (the first chooses students).
    await userEvent.click(screen.getAllByRole('combobox')[1]!);
    const subjects = screen.getByRole('listbox');

    expect(within(subjects).getByText('Math')).toBeTruthy();
    expect(within(subjects).getByText('Other')).toBeTruthy();
  });
});
