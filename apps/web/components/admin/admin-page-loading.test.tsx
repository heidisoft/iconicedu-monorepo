import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
import { AdminPageLoading } from '@iconicedu/web/components/admin/admin-page-loading';
import { PageLoading } from '@iconicedu/web/components/page-loading';

const nav = vi.hoisted(() => ({
  pathname: '/i/admin/users',
  search: '',
}));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  DashboardHeader: ({ title }: { title?: string }) => <header>{title}</header>,
}));

function renderInAdmin(ui: React.ReactElement) {
  return render(
    <AdminMenuProvider
      value={{ basePath: '/i', payments: false, billingOperations: false }}
    >
      {ui}
    </AdminMenuProvider>,
  );
}

describe('AdminPageLoading', () => {
  it('keeps the area menu and announces what is loading', () => {
    nav.pathname = '/i/admin/classrooms';
    nav.search = '';
    renderInAdmin(<AdminPageLoading title="Classrooms" area="classrooms" />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading classrooms…');
    expect(screen.getByRole('link', { name: /All classrooms/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('highlights the list view from the URL while the page loads', () => {
    nav.pathname = '/i/admin/users';
    nav.search = 'view=staff';
    renderInAdmin(<AdminPageLoading title="Users" area="users" />);

    expect(screen.getByRole('link', { name: /Staff/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: /All users/ })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('highlights the list an editor was opened from', () => {
    nav.pathname = '/i/admin/channels/c1';
    nav.search = 'from=dms';
    renderInAdmin(
      <AdminPageLoading title="Edit Channel" area="channels" variant="editor" />,
    );

    expect(screen.getByRole('link', { name: /Direct messages/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('falls back to a skeleton menu when no area is given', () => {
    renderInAdmin(<AdminPageLoading label="Loading…" />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it.each([
    'list',
    'editor',
    'profile-editor',
    'form',
    'overview',
    'table',
    'filters',
    'tabs',
    'stats',
    'tiles',
    'settings',
    'detail',
  ] as const)('draws a %s page inside the one announced region', (variant) => {
    renderInAdmin(<AdminPageLoading label="Loading…" variant={variant} />);

    expect(
      screen.getByRole('status').querySelectorAll('[data-slot="skeleton"]').length,
    ).toBeGreaterThan(2);
  });
});

describe('PageLoading', () => {
  it('shows the page title and a neutral skeleton', () => {
    render(<PageLoading title="Calendar" />);

    expect(screen.getByRole('banner')).toHaveTextContent('Calendar');
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
  });

  it('shows a conversation skeleton for chat pages', () => {
    render(<PageLoading variant="chat" />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading conversation…');
  });
});
