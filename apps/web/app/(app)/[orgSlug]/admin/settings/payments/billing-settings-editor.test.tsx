import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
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
      source: 'manual',
    },
  ],
  receiptIdentities: [],
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(overview);
  post.mockReset().mockResolvedValue({ id: 'new' });
});

it('lists current and scheduled discounts in a table, without unrelated settings', async () => {
  const { rerender } = render(
    <BillingSettingsEditor orgId="org-a" section="discounts" />,
  );
  const table = await screen.findByRole('table', { name: 'Discounts' });
  const row = within(table).getByRole('row', { name: /Sibling discount/ });
  expect(within(row).getByText('Rivera')).toBeInTheDocument();
  expect(within(row).getByText('10%')).toBeInTheDocument();
  expect(within(row).getByText('From 2027-01-01')).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: 'Tax' })).not.toBeInTheDocument();
  rerender(<BillingSettingsEditor orgId="org-a" section="tax" />);
  const tax = screen.getByRole('table', { name: 'Tax' });
  expect(within(tax).getByText('GST')).toBeInTheDocument();
  expect(within(tax).getByText('Include tax')).toBeInTheDocument();
  expect(within(tax).getByText('In effect')).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: 'Discounts' })).not.toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/billing/org-a/settings/overview', undefined, {
    cache: 'no-store',
  });
});

it('adds a family discount in basis points and a tax rate from dialogs', async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <BillingSettingsEditor orgId="org-a" section="discounts" />,
  );
  await user.click(await screen.findByRole('button', { name: 'New discount' }));
  const discounts = within(await screen.findByRole('form', { name: 'New discount' }));
  // A family discount needs the family chosen; it is no longer the first by default.
  await user.selectOptions(discounts.getByLabelText('Family'), 'family-a');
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
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  rerender(<BillingSettingsEditor orgId="org-a" section="tax" />);
  await user.click(await screen.findByRole('button', { name: 'New tax rate' }));
  const tax = within(await screen.findByRole('form', { name: 'New tax rate' }));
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
  expect(await screen.findByRole('status')).toHaveTextContent('Saved');
});

it('changes a row from a form filled with that row', async () => {
  const user = userEvent.setup();
  render(<BillingSettingsEditor orgId="org-a" section="discounts" />);
  await user.click(
    await screen.findByRole('button', { name: 'Edit Sibling discount for Rivera' }),
  );
  const form = within(await screen.findByRole('form', { name: 'Change discount' }));
  expect(form.getByLabelText('Family')).toHaveValue('family-a');
  expect(form.getByLabelText('Amount')).toHaveValue(10);
  expect(form.getByLabelText('Shown to families as')).toHaveValue('Sibling discount');
});

it('reports a refused change and keeps the dialog open', async () => {
  post.mockRejectedValueOnce(new Error('Billing permission required'));
  const user = userEvent.setup();
  render(<BillingSettingsEditor orgId="org-a" section="receipts" />);
  await user.click(await screen.findByRole('button', { name: 'Add receipt details' }));
  const receipts = within(
    await screen.findByRole('form', { name: 'Add receipt details' }),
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

it('offers Stripe Tax only behind its flag', async () => {
  const { rerender } = render(<BillingSettingsEditor orgId="org-a" section="tax" />);
  await screen.findByRole('table', { name: 'Tax' });
  expect(
    screen.queryByRole('button', { name: 'Use Stripe Tax' }),
  ).not.toBeInTheDocument();
  rerender(<BillingSettingsEditor orgId="org-a" section="tax" stripeTax />);
  expect(screen.getByRole('button', { name: 'Use Stripe Tax' })).toBeInTheDocument();
});

it('publishes the rate Stripe Tax calculates and says what changed (ADR-009)', async () => {
  const user = userEvent.setup();
  post.mockResolvedValueOnce({
    published: true,
    settingId: 'tax-b',
    basisPoints: 1000,
    inclusive: true,
    label: 'GST',
    calculationId: 'taxcalc_1',
    effectiveFrom: '2026-12-07',
  });
  get.mockResolvedValue({
    ...overview,
    taxRates: [{ ...overview.taxRates[0]!, id: 'tax-b', source: 'stripe' }],
  });
  render(<BillingSettingsEditor orgId="org-a" section="tax" stripeTax />);
  await user.click(await screen.findByRole('button', { name: 'Use Stripe Tax' }));
  const stripe = within(await screen.findByRole('form', { name: 'Use Stripe Tax' }));
  await user.click(stripe.getByLabelText('Prices include tax'));
  await user.type(stripe.getByLabelText('Reason for the change'), 'Use Stripe Tax');
  await user.click(stripe.getByRole('button', { name: 'Get rate from Stripe' }));

  expect(post).toHaveBeenLastCalledWith('/billing/org-a/pricing/tax/stripe-sync', {
    effectiveFrom: '2026-12-07',
    reason: 'Use Stripe Tax',
    currency: 'AUD',
    inclusive: true,
  });
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Published GST 10% from Stripe Tax, from 2026-12-07.',
  );
  expect(screen.getByText('Stripe Tax')).toBeInTheDocument();
});

it('groups billing settings and picks currency and timezone from lists', async () => {
  get.mockImplementation(async (path: string) =>
    path.includes('/fx/')
      ? { base: null, feedAvailable: false, feedRatesAsOf: null, rates: [] }
      : overview,
  );
  post.mockResolvedValue({});
  render(<BillingSettingsEditor orgId="org-1" section="billing" />);

  await userEvent.click(await screen.findByRole('button', { name: 'Set up billing' }));
  const form = await screen.findByRole('form', { name: 'Set up billing' });
  for (const legend of [
    'Currency and time',
    'Notice and deadlines',
    'Bills and payments',
    'Family credit',
    'Checkout',
  ])
    expect(within(form).getByText(legend)).toBeInTheDocument();

  const currency = within(form).getByRole('combobox', { name: 'Currency' });
  expect(
    within(currency).getByRole('option', { name: 'AUD · Australian Dollar' }),
  ).toBeInTheDocument();
  await userEvent.selectOptions(currency, 'AUD');
  await userEvent.selectOptions(
    within(form).getByRole('combobox', { name: 'Billing timezone' }),
    'Australia/Sydney',
  );
  await userEvent.type(
    within(form).getByLabelText(/Reason for the change/),
    'Move to AUD',
  );
  await userEvent.click(
    within(form).getByRole('button', { name: 'Publish billing settings' }),
  );

  expect(post).toHaveBeenCalledWith(
    '/billing/org-1/settings',
    expect.objectContaining({
      currency: 'AUD',
      billingTimezone: 'Australia/Sydney',
      autoReloadMaxPerDay: 1,
    }),
  );
});
