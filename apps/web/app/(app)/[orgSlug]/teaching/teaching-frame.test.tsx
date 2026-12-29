import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { TeachingFrame } from './teaching-frame';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/teaching',
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  DashboardHeader: ({ title }: { title?: string }) => <header>{title}</header>,
}));

beforeEach(() => {
  nav.search = '';
});

function menu() {
  render(<TeachingFrame>content</TeachingFrame>);
  return within(screen.getByRole('navigation', { name: 'Teaching' }));
}

it('lists every page in the side menu, without Lessons', () => {
  const links = menu().getAllByRole('link');
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Availability', '/acme/teaching?tab=availability'],
    ['Away times', '/acme/teaching?tab=away'],
    ['Rates', '/acme/teaching?tab=rates'],
    ['Cancellations', '/acme/teaching?tab=cancellations'],
    ['Extra lessons', '/acme/teaching?tab=extra'],
    ['New class', '/acme/teaching?tab=new-class'],
    ['Invite families', '/acme/teaching?tab=invite'],
  ]);
});

it.each([
  ['', 'Availability', 'Weekly availability'],
  ['tab=rates', 'Rates', 'Your rates'],
  ['tab=lessons', 'Availability', 'Weekly availability'],
])('highlights and titles the page for "%s"', (search, item, title) => {
  nav.search = search;
  expect(menu().getByRole('link', { current: 'page' })).toHaveTextContent(item);
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
});
