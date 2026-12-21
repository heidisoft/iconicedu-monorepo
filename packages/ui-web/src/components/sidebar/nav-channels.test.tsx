import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SidebarProvider } from '@iconicedu/ui-web/ui/sidebar';
import { NavChannels } from './nav-channels';

function renderNav(browseHref?: string) {
  render(
    <SidebarProvider>
      <NavChannels channels={[]} dashboardBasePath="/academy" browseHref={browseHref} />
    </SidebarProvider>,
  );
}

it('links to Browse channels when given somewhere to browse', () => {
  renderNav('/academy/channels');
  expect(screen.getByRole('link', { name: /Browse channels/ })).toHaveAttribute(
    'href',
    '/academy/channels',
  );
});

it('leaves it out otherwise', () => {
  renderNav();
  expect(screen.queryByText('Browse channels')).toBeNull();
});
