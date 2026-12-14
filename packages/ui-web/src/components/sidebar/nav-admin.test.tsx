import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { SidebarProvider } from '@iconicedu/ui-web/ui/sidebar';
import { NavAdmin } from './nav-admin';

const SECTIONS = [
  { title: 'Users', iconKey: 'users' as const, url: '/i/admin/users' },
  {
    title: 'Classrooms',
    iconKey: 'learning_spaces' as const,
    url: '/i/admin/classrooms',
    activePaths: ['/i/admin/attendance'],
  },
  {
    title: 'Settings',
    iconKey: 'settings' as const,
    url: '/i/admin/settings/general',
    activePaths: ['/i/admin/settings'],
  },
  {
    title: 'System',
    iconKey: 'system' as const,
    url: '/i/admin/activity',
    activePaths: ['/i/admin/activity', '/i/admin/tools', '/i/admin/settings/audit'],
  },
];

function renderNav(activePath: string) {
  render(
    <SidebarProvider>
      <NavAdmin sections={SECTIONS} activePath={activePath} />
    </SidebarProvider>,
  );
}

describe('NavAdmin', () => {
  it('shows one link per admin area, with no sub-menus to expand', () => {
    renderNav('/i');
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/i/admin/users',
      '/i/admin/classrooms',
      '/i/admin/settings/general',
      '/i/admin/activity',
    ]);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('highlights an area on any of its pages', () => {
    renderNav('/i/admin/settings/payments');
    expect(screen.getByRole('link', { name: 'Settings', current: 'page' })).toBeVisible();

    renderNav('/i/admin/attendance/sessions');
    expect(
      screen.getByRole('link', { name: 'Classrooms', current: 'page' }),
    ).toBeVisible();
    expect(screen.getAllByRole('link', { name: 'Users' })[0]).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('highlights only the closest match when one area sits inside another path', () => {
    renderNav('/i/admin/settings/audit');
    expect(screen.getByRole('link', { name: 'System', current: 'page' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Settings' })).not.toHaveAttribute(
      'aria-current',
    );
  });
});
