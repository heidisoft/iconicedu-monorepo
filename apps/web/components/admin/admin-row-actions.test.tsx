import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DropdownMenuItem } from '@iconicedu/ui-web';

import { AdminRowActions } from './admin-row-actions';

describe('AdminRowActions', () => {
  it('shows Edit, then a More menu holding the other actions', async () => {
    const onEdit = vi.fn();
    const onArchive = vi.fn();
    render(
      <AdminRowActions name="Algebra" onEdit={onEdit}>
        <DropdownMenuItem onSelect={onArchive}>Archive</DropdownMenuItem>
      </AdminRowActions>,
    );

    const edit = screen.getByRole('button', { name: 'Edit Algebra' });
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);

    const more = screen.getByRole('button', { name: 'More actions for Algebra' });
    expect(edit.compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it('disables both buttons while a row action is pending', () => {
    render(
      <AdminRowActions name="Algebra" onEdit={() => {}} pending>
        <DropdownMenuItem>Archive</DropdownMenuItem>
      </AdminRowActions>,
    );

    expect(screen.getByRole('button', { name: 'Edit Algebra' })).toBeDisabled();
    const more = screen.getByRole('button', { name: 'More actions for Algebra' });
    expect(more).toBeDisabled();
    expect(more).toHaveAttribute('aria-busy', 'true');
  });

  it('omits the menu when there are no other actions', () => {
    render(<AdminRowActions name="Algebra" onEdit={() => {}} />);
    expect(
      screen.queryByRole('button', { name: 'More actions for Algebra' }),
    ).not.toBeInTheDocument();
  });
});
