import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingSettingsOverviewVM } from '@iconicedu/shared-types';
import { BillingSettingsEditor } from './billing-settings-editor';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, post }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const overview: BillingSettingsOverviewVM = {
  today: '2026-12-07',
  currency: 'AUD',
  subjects: [{ id: 'subject-a', name: 'Maths' }],
  families: [{ id: 'family-a', name: 'Rivera' }],
  settings: [],
  offerings: [],
  pricingDefaults: [],
  rateBounds: [],
  discounts: [
    {
      id: 'discount-a',
      effectiveFrom: '2027-01-01',
      current: false,
      scope: 'family',
      scopeId: 'family-a',
      currency: 'AUD',
      unit: 'percentage',
      amount: 1000,
      label: 'Sibling discount',
    },
  ],
  taxRates: [
    {
      id: 'tax-a',
      effectiveFrom: '2026-12-01',
      current: true,
      currency: 'AUD',
      basisPoints: 1000,
      inclusive: true,
      label: 'GST',
    },
  ],
  receiptIdentities: [],
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(overview);
  post.mockReset().mockResolvedValue({ id: 'new' });
});

it('shows current and scheduled discounts without unrelated settings', async () => {
  const { rerender } = render(
    <BillingSettingsEditor orgId="org-a" section="discounts" />,
  );
  expect(await screen.findByText('Sibling discount (Rivera): 10%')).toBeInTheDocument();
  expect(screen.getByText('From 2027-01-01')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Tax' })).not.toBeInTheDocument();
  rerender(<BillingSettingsEditor orgId="org-a" section="tax" />);
  expect(screen.getByText('GST 10%, included in prices')).toBeInTheDocument();
  expect(screen.queryByRole('form', { name: 'Discounts' })).not.toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/billing/org-a/settings/overview', undefined, {
    cache: 'no-store',
  });
});

it('publishes a family discount in basis points and a tax rate', async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <BillingSettingsEditor orgId="org-a" section="discounts" />,
  );
  const discounts = within(await screen.findByRole('form', { name: 'Discounts' }));
  await user.type(discounts.getByLabelText('Amount'), '12.5');
  await user.type(discounts.getByLabelText('Shown to families as'), 'Sibling discount');
  await user.type(discounts.getByLabelText('Reason for the change'), 'Second child');
  await user.click(discounts.getByRole('button', { name: 'Publish discount' }));
  expect(post).toHaveBeenCalledWith('/billing/org-a/pricing/discounts', {
    effectiveFrom: '2026-12-07',
    reason: 'Second child',
    currency: 'AUD',
    scope: 'family',
    scopeId: 'family-a',
    unit: 'percentage',
    amount: 1250,
    label: 'Sibling discount',
  });

  rerender(<BillingSettingsEditor orgId="org-a" section="tax" />);
  const tax = within(await screen.findByRole('form', { name: 'Tax' }));
  await user.clear(tax.getByLabelText('Tax name'));
  await user.type(tax.getByLabelText('Tax name'), 'GST');
  await user.type(tax.getByLabelText('Rate (%)'), '10');
  await user.click(tax.getByLabelText('Prices include tax'));
  await user.type(tax.getByLabelText('Reason for the change'), 'Registered for GST');
  await user.click(tax.getByRole('button', { name: 'Publish tax rate' }));
  expect(post).toHaveBeenLastCalledWith('/billing/org-a/pricing/tax', {
    effectiveFrom: '2026-12-07',
    reason: 'Registered for GST',
    currency: 'AUD',
    basisPoints: 1000,
    inclusive: true,
    label: 'GST',
  });
  expect(await tax.findByRole('status')).toHaveTextContent('Saved');
});

it('reports a refused change', async () => {
  post.mockRejectedValueOnce(new Error('Billing permission required'));
  const user = userEvent.setup();
  render(<BillingSettingsEditor orgId="org-a" section="receipts" />);
  const receipts = within(
    await screen.findByRole('form', { name: 'Receipts and branding' }),
  );
  await user.type(receipts.getByLabelText('Legal name'), 'Iconic Academy Pty Ltd');
  await user.type(receipts.getByLabelText('Address'), '1 Example St');
  await user.type(receipts.getByLabelText('Support email'), 'billing@example.com');
  await user.type(receipts.getByLabelText('Reason for the change'), 'Set up');
  await user.click(receipts.getByRole('button', { name: 'Publish receipt details' }));
  expect(await receipts.findByRole('alert')).toHaveTextContent(
    'Billing permission required',
  );
});
