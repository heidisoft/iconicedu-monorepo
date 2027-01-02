import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { BillingAudit } from './billing-audit';

const { get, getText } = vi.hoisted(() => ({ get: vi.fn(), getText: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, getText }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
// The family filter's names load separately; these tests cover the audit calls.
vi.mock('@iconicedu/web/components/admin/lookup-select', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@iconicedu/web/components/admin/lookup-select')
  >()),
  billingLookupsSource: () => ({}),
}));

it('loads and pages audit results using the submitted filters', async () => {
  get.mockResolvedValueOnce({ events: [], nextOffset: 50 });
  get.mockResolvedValueOnce({ events: [], nextOffset: null });
  const user = userEvent.setup();
  render(<BillingAudit orgId="org-a" />);
  await user.type(screen.getByLabelText('Action'), 'ledger_purchase_posted');
  await user.click(screen.getByRole('button', { name: 'Search audit log' }));
  await user.click(await screen.findByRole('button', { name: 'Next page' }));
  expect(get).toHaveBeenLastCalledWith(
    '/billing/org-a/audit',
    expect.objectContaining({ action: 'ledger_purchase_posted', offset: 50 }),
    { cache: 'no-store' },
  );
});

it('requests CSV for the displayed page using the applied filters', async () => {
  get.mockResolvedValueOnce({
    events: [{ id: 'event-a', createdAt: '2026-12-01T00:00:00Z', action: 'purchase' }],
    nextOffset: null,
  });
  getText.mockRejectedValueOnce(new Error('Download failed'));
  const user = userEvent.setup();
  render(<BillingAudit orgId="org-a" />);
  await user.type(screen.getByLabelText('Action'), 'purchase');
  await user.click(screen.getByRole('button', { name: 'Search audit log' }));
  await user.click(await screen.findByRole('button', { name: 'Download page as CSV' }));
  expect(getText).toHaveBeenCalledWith(
    '/billing/org-a/audit/export',
    expect.objectContaining({ action: 'purchase', offset: 0 }),
    { cache: 'no-store' },
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not download');
});
