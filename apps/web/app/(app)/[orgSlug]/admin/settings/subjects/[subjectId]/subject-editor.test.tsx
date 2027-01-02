import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  BillingSettingsOverviewVM,
  OrgPermissionKey,
  PriceTableVM,
} from '@iconicedu/shared-types';
import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
import { SubjectCatalogSettingsDashboard } from '../subject-catalog-settings-dashboard';
import { SubjectEditor } from './subject-editor';

const { get, post, push, priceTable, subjects } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  priceTable: vi.fn(),
  subjects: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
// Subject catalog calls go to their own mocks so the billing assertions
// below keep seeing only billing traffic.
const SUBJECTS = '/admin/settings/subjects';
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({
    get: (path: string, query?: unknown) =>
      path === SUBJECTS
        ? subjects.get(path, query)
        : path.endsWith('/price-table')
          ? priceTable(path, query)
          : get(path, query),
    post: (path: string, body?: unknown) =>
      path === SUBJECTS ? subjects.post(path, body) : post(path, body),
    patch: (path: string, body?: unknown) => subjects.patch(path, body),
  }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/i/admin/settings/subjects',
}));

const maths = {
  id: 'maths',
  orgId: 'org-a',
  subject: 'Maths',
  subjectKey: 'maths',
  isActive: true,
  sortOrder: 10,
  learningSpaceCount: 2,
  educatorProfileCount: 1,
  usageCount: 3,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};
const row = { effectiveFrom: '2026-12-01', current: true, currency: 'AUD' };
const overview: BillingSettingsOverviewVM = {
  today: '2026-12-14',
  currency: 'AUD',
  subjects: [
    {
      id: 'maths',
      name: 'Maths',
      missing: ['default_rate', 'meeting_provider', 'tutor'],
    },
  ],
  families: [],
  settings: [],
  offerings: [],
  pricingDefaults: [
    {
      ...row,
      id: 'academy',
      kind: 'organization_margin',
      subjectId: null,
      amount: 1200,
      marginUnit: 'fixed',
    },
  ],
  rateBounds: [
    {
      ...row,
      id: 'range',
      subjectId: null,
      minimum: 3000,
      maximum: 9000,
      allowTutorSubmission: true,
      requireStaffApproval: true,
    },
  ],
  discounts: [],
  taxRates: [],
  receiptIdentities: [],
  receiptDefaults: null,
};

const table: PriceTableVM = {
  asOf: '2026-12-14',
  payCurrency: 'AUD',
  academyCurrency: 'AUD',
  familyCurrency: 'AUD',
  familyCurrencies: ['AUD'],
  showsFamilyPrices: true,
  gradeIds: [],
  subjects: [
    {
      subjectId: 'maths',
      subject: 'Maths',
      range: null,
      rows: [
        {
          gradeId: null,
          tutorPay: { current: null, upcoming: null },
          tutorHourly: null,
          familyPricing: { current: null, upcoming: null },
          hourlyPrice: null,
        },
      ],
    },
  ],
};
let items = [maths];
const sent = (method: 'POST' | 'PATCH') =>
  (method === 'POST' ? subjects.post : subjects.patch).mock.calls
    .filter(([path]) => path === SUBJECTS)
    .map(([, body]) => body);

beforeEach(() => {
  items = [maths];
  push.mockReset();
  priceTable.mockReset().mockResolvedValue(table);
  get.mockReset().mockResolvedValue(overview);
  post.mockReset().mockResolvedValue({ id: 'new' });
  subjects.get.mockReset().mockImplementation(async () => ({ items }));
  subjects.post.mockReset().mockResolvedValue({ success: true });
  subjects.patch.mockReset().mockResolvedValue({ success: true });
});

function renderIn(
  children: React.ReactNode,
  permissions: OrgPermissionKey[] | null = null,
) {
  render(
    <AdminMenuProvider
      value={{ basePath: '/i', payments: true, billingOperations: true, permissions }}
    >
      {children}
    </AdminMenuProvider>,
  );
}
const editor = <SubjectEditor orgId="org-a" orgSlug="i" subjectId="maths" />;

it('renames a subject without touching its prices', async () => {
  const user = userEvent.setup();
  renderIn(editor);
  const form = within(await screen.findByRole('form', { name: 'Subject details' }));
  expect(form.getByRole('button', { name: 'Save details' })).toBeDisabled();
  await user.clear(form.getByLabelText(/Subject name/));
  await user.type(form.getByLabelText(/Subject name/), 'Pure Maths');
  await user.click(form.getByRole('button', { name: 'Save details' }));
  await waitFor(() =>
    expect(sent('PATCH')).toEqual([
      {
        orgId: 'org-a',
        subjectId: 'maths',
        subject: 'Pure Maths',
        subjectKey: 'pure-maths',
      },
    ]),
  );
  expect(post).not.toHaveBeenCalled();
});

it('lists what still stops families booking, with where to fix each', async () => {
  renderIn(editor);
  const card = within(
    await screen.findByRole('region', { name: 'Families can’t book this subject yet' }),
  );
  expect(card.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
    '#tutor-pay',
    '/i/admin/settings/classrooms',
    '/i/admin/users/tutors',
  ]);
  expect(
    card.getByRole('link', { name: 'Choose a default meeting provider for classrooms' }),
  ).toBeVisible();
});

it('shows inherited settings as inherited, and does not copy them into a new one', async () => {
  const user = userEvent.setup();
  renderIn(editor);
  expect(
    await screen.findByText('Uses the academy range: A$30.00 to A$90.00 an hour.'),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Set range' }));
  const form = within(screen.getByRole('form', { name: 'Set range' }));
  expect(form.getByLabelText(/Minimum/)).toHaveValue('');
  await user.selectOptions(form.getByLabelText('Currency'), 'LKR');
  await user.type(form.getByLabelText(/Minimum/), '1000');
  await user.type(form.getByLabelText(/Maximum/), '4000');
  await user.type(form.getByLabelText(/Reason for the change/), 'Sri Lanka');
  await user.click(form.getByRole('button', { name: 'Publish range' }));
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/billing/org-a/pricing/rate-bounds',
    expect.objectContaining({
      subjectId: 'maths',
      currency: 'LKR',
      minimum: 100000,
      maximum: 400000,
    }),
  );
});

it('saves this subject’s default prices by grade (ADR-043)', async () => {
  const user = userEvent.setup();
  post.mockResolvedValue({ saved: 1, classes: [] });
  renderIn(editor);
  await user.click(await screen.findByRole('button', { name: 'Edit prices' }));
  const form = within(await screen.findByRole('form', { name: 'Edit prices' }));
  await user.type(form.getByLabelText('Tutor is paid (AUD)'), '45.50');
  await user.type(form.getByLabelText('Family pays (AUD)'), '60');
  await user.type(form.getByLabelText(/^Reason/), 'Launch');
  await user.click(form.getByRole('button', { name: 'Save prices' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/billing/org-a/pricing/subjects/maths/price-table',
      expect.objectContaining({
        payCurrency: 'AUD',
        reason: 'Launch',
        rows: [
          {
            subjectId: 'maths',
            gradeIds: null,
            tutorPayMinor: 4550,
            familyPricing: { method: 'fixed_rate', amount: 6000 },
          },
        ],
      }),
    ),
  );
});

it('shows only the details to people without billing settings access', async () => {
  renderIn(editor, ['settings.subjects', 'billing.view']);
  expect(await screen.findByRole('form', { name: 'Subject details' })).toBeVisible();
  expect(screen.queryByText('Default prices')).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalled();
});

it('keeps a hidden subject’s prices read-only', async () => {
  items = [{ ...maths, isActive: false }];
  renderIn(editor);
  expect(await screen.findByText('Tutor rate range')).toBeVisible();
  expect(screen.queryByText('Default prices')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Set range' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Restore' })).toBeVisible();
});

it('opens a new subject’s page so its setup can be finished', async () => {
  const user = userEvent.setup();
  renderIn(
    <SubjectCatalogSettingsDashboard
      orgId="org-a"
      basePath="/i/admin/settings/subjects"
    />,
  );
  expect(await screen.findByText('Can’t be booked yet')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'New subject' }));
  await user.type(screen.getByLabelText(/Subject name/), 'Art History');
  items = [
    maths,
    { ...maths, id: 'art', subject: 'Art History', subjectKey: 'art-history' },
  ];
  await user.click(screen.getByRole('button', { name: 'Add subject' }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith('/i/admin/settings/subjects/art'),
  );
  expect(sent('POST')).toEqual([{ orgId: 'org-a', subject: 'Art History' }]);
});
