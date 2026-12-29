import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BillingSettingsOverviewVM } from '@iconicedu/shared-types';
import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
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
  subjects: [{ id: 'subject-a', name: 'Maths', missing: [] }],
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
  receiptDefaults: {
    legalName: 'Example Academy',
    address: '10 Example Street',
    supportEmail: 'office@example.test',
  },
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(overview);
  post.mockReset().mockResolvedValue({ id: 'new' });
});

it('prefills the first receipt version from Organization Settings and publishes edits', async () => {
  const user = userEvent.setup();
  render(<BillingSettingsEditor orgId="org-a" section="receipts" />);
  await user.click(await screen.findByRole('button', { name: 'Add receipt version' }));
  const form = within(screen.getByRole('form', { name: 'Add receipt version' }));
  expect(form.getByLabelText('Legal name')).toHaveValue('Example Academy');
  expect(form.getByLabelText('Address')).toHaveValue('10 Example Street');
  expect(form.getByLabelText('Support email')).toHaveValue('office@example.test');
  expect(form.getByLabelText('Tax ID')).toHaveValue('');
  await user.clear(form.getByLabelText('Support email'));
  await user.type(form.getByLabelText('Support email'), 'receipts@example.test');
  await user.type(form.getByLabelText('Reason for the change'), 'Set up receipts');
  await user.click(form.getByRole('button', { name: 'Publish receipt details' }));
  expect(post).toHaveBeenCalledWith('/billing/org-a/settings/receipt-identity', {
    effectiveFrom: overview.today,
    reason: 'Set up receipts',
    legalName: 'Example Academy',
    address: '10 Example Street',
    supportEmail: 'receipts@example.test',
    taxId: undefined,
    logoUrl: undefined,
  });
});

it('prefills a new version from the active receipt and edits the selected version', async () => {
  const active = {
    id: 'active',
    effectiveFrom: '2026-12-01',
    current: true,
    legalName: 'Current receipt name',
    address: 'Current address',
    supportEmail: 'receipts@example.test',
    taxId: null,
    logoUrl: null,
  };
  get.mockResolvedValue({
    ...overview,
    receiptIdentities: [
      active,
      {
        ...active,
        id: 'scheduled',
        effectiveFrom: '2027-01-01',
        current: false,
        legalName: 'Scheduled receipt name',
      },
    ],
  });
  const user = userEvent.setup();
  render(<BillingSettingsEditor orgId="org-a" section="receipts" />);
  await user.click(await screen.findByRole('button', { name: 'Add receipt version' }));
  expect(screen.getByLabelText('Legal name')).toHaveValue(active.legalName);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(
    screen.getByRole('button', { name: 'Edit receipt details from 2027-01-01' }),
  );
  expect(screen.getByLabelText('Legal name')).toHaveValue('Scheduled receipt name');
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
  await user.click(await screen.findByRole('button', { name: 'Add receipt version' }));
  const receipts = within(
    await screen.findByRole('form', { name: 'Add receipt version' }),
  );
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
  const unpaid = within(form).getByRole('combobox', { name: 'Unpaid lessons allowed' });
  expect(unpaid).toHaveValue('1');
  await userEvent.selectOptions(unpaid, 'None: pay before every lesson');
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
      paymentAllowanceWeeks: 0,
      autoReloadMaxPerDay: 1,
    }),
  );
});

it('keeps the academy currency once billing is set up, and points to General (ADR-040 §9)', async () => {
  get.mockImplementation(async (path: string) =>
    path.includes('/fx/')
      ? { base: null, feedAvailable: false, feedRatesAsOf: null, rates: [] }
      : {
          ...overview,
          settings: [
            {
              id: 'setting-1',
              effectiveFrom: '2026-12-01',
              current: true,
              currency: 'AUD',
              billingTimezone: 'Australia/Sydney',
            },
          ],
        },
  );
  post.mockResolvedValue({});
  render(<BillingSettingsEditor orgId="org-1" section="billing" />);

  await userEvent.click(await screen.findByRole('button', { name: 'Change settings' }));
  const form = await screen.findByRole('form', { name: 'Change settings' });
  expect(within(form).queryByRole('combobox', { name: 'Currency' })).toBeNull();
  expect(within(form).getByLabelText('Academy currency')).toHaveTextContent('AUD');
  expect(within(form).getByRole('link', { name: 'Settings → General' })).toHaveAttribute(
    'href',
    '/admin/settings/general',
  );
  await userEvent.type(within(form).getByLabelText(/Reason for the change/), 'Notice');
  await userEvent.click(
    within(form).getByRole('button', { name: 'Publish billing settings' }),
  );
  expect(post).toHaveBeenCalledWith(
    '/billing/org-1/settings',
    expect.objectContaining({ currency: 'AUD' }),
  );
});

it('changes only the academy family pricing rule, and links to subjects that have their own', async () => {
  const user = userEvent.setup();
  const row = { effectiveFrom: '2026-12-01', current: true, currency: 'AUD' };
  get.mockResolvedValue({
    ...overview,
    pricingDefaults: [
      {
        ...row,
        id: 'org',
        kind: 'organization_margin',
        subjectId: null,
        amount: 1200,
        marginUnit: 'fixed',
      },
      {
        ...row,
        id: 'own',
        kind: 'subject_margin',
        subjectId: 'subject-a',
        amount: 2000,
        marginUnit: 'percentage',
      },
      {
        ...row,
        id: 'rate',
        kind: 'subject_rate',
        subjectId: 'subject-a',
        amount: 4000,
        marginUnit: null,
      },
    ],
  });
  render(
    <AdminMenuProvider
      value={{ basePath: '/i', payments: true, billingOperations: true }}
    >
      <BillingSettingsEditor orgId="org-a" section="rates" />
    </AdminMenuProvider>,
  );
  const table = within(await screen.findByRole('table', { name: 'Family pricing' }));
  expect(table.getByText('Tutor rate + AUD 12.00 a lesson')).toBeVisible();
  expect(table.getAllByRole('row')).toHaveLength(2);
  // Maths has its own tutor rate and its own pricing rule, so both lists name it.
  for (const link of screen.getAllByRole('link', { name: 'Maths' }))
    expect(link).toHaveAttribute('href', '/i/admin/settings/subjects/subject-a');

  await user.click(screen.getByRole('button', { name: 'Set default rate' }));
  const rate = within(screen.getByRole('form', { name: 'Set default rate' }));
  await user.selectOptions(rate.getByLabelText('Currency'), 'LKR');
  await user.type(rate.getByLabelText('Tutor earns per lesson'), '2500');
  await user.type(rate.getByLabelText('Reason for the change'), 'New default');
  await user.click(rate.getByRole('button', { name: 'Publish rate' }));
  expect(post).toHaveBeenCalledWith('/billing/org-a/pricing/defaults', {
    effectiveFrom: overview.today,
    reason: 'New default',
    currency: 'LKR',
    kind: 'organization_rate',
    amount: 250000,
  });

  await user.click(screen.getByRole('button', { name: 'Change rule' }));
  const form = within(screen.getByRole('form', { name: 'Change rule' }));
  expect(form.getByLabelText('Families pay')).toHaveValue('plus_amount');
  await user.clear(form.getByLabelText('Amount'));
  await user.type(form.getByLabelText('Amount'), '15');
  await user.type(form.getByLabelText('Reason for the change'), 'New year');
  await user.click(form.getByRole('button', { name: 'Publish rule' }));
  expect(post).toHaveBeenCalledWith('/billing/org-a/pricing/family-pricing', {
    effectiveFrom: overview.today,
    reason: 'New year',
    currency: 'AUD',
    subjectId: undefined,
    method: 'plus_amount',
    amount: 1500,
  });
});

it('prices an enabled family currency on its own while family currencies are on (ADR-035)', async () => {
  const user = userEvent.setup();
  const row = { effectiveFrom: '2026-12-01', current: true, currency: 'AUD' };
  const family = (currency: string, enabled: boolean, academy = false) => ({
    currency,
    academy,
    enabled,
    roundingStepMinor: 100,
    roundingStepIsDefault: true,
    regional: false,
    familyCount: 0,
  });
  get.mockResolvedValue({
    ...overview,
    pricingDefaults: [
      {
        ...row,
        id: 'org',
        kind: 'organization_margin',
        subjectId: null,
        amount: 1200,
        marginUnit: 'fixed',
      },
    ],
    familyCurrencies: {
      academyCurrency: 'AUD',
      currencies: [family('AUD', true, true), family('USD', true), family('GBP', false)],
      review: [],
    },
  });
  render(
    <AdminMenuProvider
      value={{ basePath: '/i', payments: true, billingOperations: true }}
    >
      <BillingSettingsEditor orgId="org-a" section="rates" />
    </AdminMenuProvider>,
  );
  const picker = await screen.findByLabelText('Pricing currency');
  expect(
    within(picker)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['AUD (academy currency)', 'USD']);
  await user.selectOptions(picker, 'USD');
  expect(
    screen.getByText(/No USD rule yet\. Families billed in USD pay the AUD rule/),
  ).toBeVisible();
  expect(screen.getByText(/until a newer AUD rule is published/)).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Change rule' }));
  const form = within(screen.getByRole('form', { name: 'Change rule' }));
  await user.selectOptions(form.getByLabelText('Families pay'), 'fixed_rate');
  await user.type(form.getByLabelText('Amount'), '60');
  await user.type(form.getByLabelText('Reason for the change'), 'US families');
  await user.click(form.getByRole('button', { name: 'Publish rule' }));
  expect(post).toHaveBeenCalledWith(
    '/billing/org-a/pricing/family-pricing',
    expect.objectContaining({ currency: 'USD', method: 'fixed_rate', amount: 6000 }),
  );
});
