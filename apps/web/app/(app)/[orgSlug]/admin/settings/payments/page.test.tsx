/* @vitest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
import Page from './page';
import TaxPage from './tax/page';
import AuditPage from './audit/page';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/',
}));

vi.mock('@iconicedu/web/flags', () => ({
  enablePaymentProviders: { run: async () => true },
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

async function renderPage(route = Page, billingOperations = true) {
  const page = await route({
    params: Promise.resolve({ orgSlug: 'i' }),
  });
  // The org layout provides the same flags the page reads.
  render(
    <AdminMenuProvider
      value={{
        basePath: '/i',
        payments: true,
        billingOperations,
      }}
    >
      {page}
    </AdminMenuProvider>,
  );
}

it('opens the Tax route and marks its link as current', async () => {
  await renderPage(TaxPage);
  expect(screen.getByRole('link', { name: 'Tax', current: 'page' })).toHaveAttribute(
    'href',
    '/i/admin/settings/payments/tax',
  );
  expect(screen.getByText('Editing tax')).toBeInTheDocument();
  expect(screen.queryByText('Provider settings content')).not.toBeInTheDocument();
  expect(screen.queryByText('Audit content')).not.toBeInTheDocument();
});

it('shows the payment settings in the Settings menu, grouped by category', async () => {
  await renderPage();
  expect(
    within(screen.getByRole('list', { name: 'Payments' })).getByRole('link', {
      name: 'Discounts',
    }),
  ).toHaveAttribute('href', '/i/admin/settings/payments/discounts');
  expect(
    within(screen.getByRole('list', { name: 'Payments' })).getByRole('link', {
      name: 'Payment methods',
      current: 'page',
    }),
  ).toHaveAttribute('href', '/i/admin/settings/payments');
});

it('opens payment methods at the Payments root', async () => {
  await renderPage();
  expect(
    screen.getByRole('link', { name: 'Payment methods', current: 'page' }),
  ).toBeVisible();
  expect(screen.getByText('Provider settings content')).toBeInTheDocument();
});

it('hides billing settings without billing operations and keeps the audit log', async () => {
  await renderPage(AuditPage, false);
  expect(screen.queryByRole('link', { name: 'Tax' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Audit log', current: 'page' })).toBeVisible();
  expect(screen.getByText('Audit content')).toBeInTheDocument();
});
