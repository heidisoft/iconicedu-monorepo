import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AdminListPagination, adminPageNumbers } from './admin-list-pagination';

describe('adminPageNumbers', () => {
  it('lists every page when there are few, and gaps around the current one otherwise', () => {
    expect(adminPageNumbers(2, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(adminPageNumbers(6, 12)).toEqual([1, -1, 5, 6, 7, -1, 12]);
    expect(adminPageNumbers(1, 12)).toEqual([1, 2, -1, 12]);
  });
});

describe('AdminListPagination', () => {
  it('shows the range, marks the current page and moves between pages', () => {
    const onPageChange = vi.fn();
    render(
      <AdminListPagination
        pageIndex={2}
        pageCount={4}
        total={35}
        pageSize={10}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByRole('navigation', { name: 'Pagination' })).toHaveTextContent(
      'Showing 11–20 of 35',
    );
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'Page 1' })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 4' }));
    expect(onPageChange.mock.calls).toEqual([[3], [4]]);
  });

  it('shows only the count when everything fits on one page', () => {
    render(
      <AdminListPagination
        pageIndex={1}
        pageCount={1}
        total={3}
        pageSize={10}
        onPageChange={() => {}}
      />,
    );
    expect(screen.getByText(/Showing/)).toHaveTextContent('Showing 1–3 of 3');
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });
});
