import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { TeachingFrame } from './teaching-frame';
import { TeachingActions } from './teaching-ui';

const nav = vi.hoisted(() => ({ path: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
}));
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  DashboardHeader: ({ title }: { title?: string }) => <header>{title}</header>,
}));

beforeEach(() => {
  nav.path = '/acme/teaching/availability';
});

function menu() {
  render(<TeachingFrame basePath="/acme/teaching">content</TeachingFrame>);
  return within(screen.getByRole('navigation', { name: 'Teaching' }));
}

it('lists every page in the side menu, without Lessons', () => {
  const links = menu().getAllByRole('link');
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Availability', '/acme/teaching/availability'],
    ['Away times', '/acme/teaching/away'],
    ['Rates', '/acme/teaching/rates'],
    ['Cancellations', '/acme/teaching/cancellations'],
    ['Extra lessons', '/acme/teaching/extra'],
    ['New class', '/acme/teaching/new-class'],
    ['Invite families', '/acme/teaching/invite'],
  ]);
});

it.each([
  ['/acme/teaching', 'Availability', 'Weekly availability'],
  ['/acme/teaching/rates', 'Rates', 'Your rates'],
  ['/acme/teaching/lessons', 'Availability', 'Weekly availability'],
])('highlights and titles the page for "%s"', (path, item, title) => {
  nav.path = path;
  expect(menu().getByRole('link', { current: 'page' })).toHaveTextContent(item);
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
});

it('takes a page’s button beside its heading', () => {
  nav.path = '/acme/teaching/away';
  render(
    <TeachingFrame basePath="/acme/teaching">
      <section aria-label="Page">
        <TeachingActions>
          <button>Add away time</button>
        </TeachingActions>
      </section>
    </TeachingFrame>,
  );
  const button = screen.getByRole('button', { name: 'Add away time' });
  expect(screen.getByRole('region', { name: 'Page' })).not.toContainElement(button);
});
