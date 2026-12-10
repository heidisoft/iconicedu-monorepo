/* @vitest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
import Page from './page';

const { bookingEnabled } = vi.hoisted(() => ({ bookingEnabled: vi.fn() }));

vi.mock('@iconicedu/web/flags', () => ({
  enablePaymentProviders: { run: async () => true },
  enableTutoringBooking: { run: bookingEnabled },
  enableStripeTax: { run: async () => false },
}));
vi.mock('@iconicedu/web/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({}),
}));
vi.mock('@iconicedu/web/lib/org/builders/org.builder', () => ({
  buildOrgBySlug: async () => ({ id: 'org-1', slug: 'i' }),
}));
vi.mock('@iconicedu/web/lib/admin/require-admin-org-context', () => ({
  requireAdminOrgContext: async () => ({ ok: true }),
}));
vi.mock('@iconicedu/web/components/admin/admin-page-layout', () => ({
  AdminPageShell: ({
    children,
    menu,
  }: {
    children: React.ReactNode;
    menu?: React.ReactNode;
  }) => (
    <main>
      {menu}
      {children}
    </main>
  ),
  AdminPageHeading: () => null,
}));
vi.mock('./payment-providers-settings', () => ({
  PaymentProvidersSettings: () => <div>Provider settings content</div>,
}));
vi.mock('./billing-settings-editor', () => ({
  BillingSettingsEditor: ({ section }: { section: string }) => (
    <div>Editing {section}</div>
  ),
}));
vi.mock('./billing-audit', () => ({
  BillingAudit: () => <div>Audit content</div>,
}));

async function renderPage(query: { section?: string; stripe?: string }) {
  const page = await Page({
    params: Promise.resolve({ orgSlug: 'i' }),
    searchParams: Promise.resolve(query),
  });
  // The org layout provides the same flags the page reads.
  render(
    <AdminMenuProvider
      value={{
        basePath: '/i',
        payments: true,
        billingOperations: await bookingEnabled(),
      }}
    >
      {page}
    </AdminMenuProvider>,
  );
}

beforeEach(() => {
  bookingEnabled.mockResolvedValue(true);
});

it('opens a bookmarked billing section and marks its link as current', async () => {
  await renderPage({ section: 'tax' });
  expect(screen.getByRole('link', { name: 'Tax', current: 'page' })).toHaveAttribute(
    'href',
    '/i/admin/settings/payments?section=tax',
  );
  expect(screen.getByText('Editing tax')).toBeInTheDocument();
  expect(screen.queryByText('Provider settings content')).not.toBeInTheDocument();
  expect(screen.queryByText('Audit content')).not.toBeInTheDocument();
});

it('shows the payment settings in the Settings menu, grouped by category', async () => {
  await renderPage({});
  expect(
    within(screen.getByRole('list', { name: 'Payments' })).getByRole('link', {
      name: 'Discounts',
    }),
  ).toHaveAttribute('href', '/i/admin/settings/payments?section=discounts');
  expect(
    within(screen.getByRole('list', { name: 'Payments' })).getByRole('link', {
      name: 'Payment methods',
      current: 'page',
    }),
  ).toHaveAttribute('href', '/i/admin/settings/payments');
});

it('keeps the Stripe return on payment methods', async () => {
  await renderPage({ section: 'tax', stripe: 'return' });
  expect(
    screen.getByRole('link', { name: 'Payment methods', current: 'page' }),
  ).toBeVisible();
  expect(screen.getByText('Provider settings content')).toBeInTheDocument();
});

it('hides booking settings when booking is off and keeps the audit log available', async () => {
  bookingEnabled.mockResolvedValue(false);
  await renderPage({ section: 'audit' });
  expect(screen.queryByRole('link', { name: 'Tax' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Audit log', current: 'page' })).toBeVisible();
  expect(screen.getByText('Audit content')).toBeInTheDocument();
});
