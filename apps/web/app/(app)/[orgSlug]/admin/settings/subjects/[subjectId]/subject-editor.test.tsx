import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type {
  BillingSettingsOverviewVM,
  OrgPermissionKey,
} from '@iconicedu/shared-types';
import { AdminMenuProvider } from '@iconicedu/web/components/admin/admin-area-menu';
import { SubjectCatalogSettingsDashboard } from '../subject-catalog-settings-dashboard';
import { SubjectEditor } from './subject-editor';

const { get, post, push, subjects } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  subjects: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
// Subject catalog calls go to their own mocks so the billing assertions
// below keep seeing only billing traffic.
const SUBJECTS = '/admin/settings/subjects';
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({
    get: (path: string, query?: unknown) =>
      path === SUBJECTS ? subjects.get(path, query) : get(path, query),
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

let items = [maths];
const sent = (method: 'POST' | 'PATCH') =>
  (method === 'POST' ? subjects.post : subjects.patch).mock.calls
    .filter(([path]) => path === SUBJECTS)
    .map(([, body]) => body);

beforeEach(() => {
  items = [maths];
  push.mockReset();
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
    await screen.findByText('Uses the academy rule: Tutor rate + AUD 12.00 a lesson.'),
  ).toBeVisible();
  expect(screen.getByText('Uses the academy range: AUD 30.00 to 90.00.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Set range' }));
  const form = within(screen.getByRole('form', { name: 'Set range' }));
  expect(form.getByLabelText(/Minimum/)).toHaveValue(null);
});

it('publishes the default rate for this subject only', async () => {
  const user = userEvent.setup();
  renderIn(editor);
  await user.click(await screen.findByRole('button', { name: 'Set rate' }));
  const form = within(screen.getByRole('form', { name: 'Set rate' }));
  await user.type(form.getByLabelText(/^Rate/), '45.50');
  await user.type(form.getByLabelText(/Reason for the change/), 'Launch');
  await user.click(form.getByRole('button', { name: 'Publish rate' }));
  expect(post).toHaveBeenCalledExactlyOnceWith('/billing/org-a/pricing/defaults', {
    effectiveFrom: '2026-12-14',
    reason: 'Launch',
    currency: 'AUD',
    kind: 'subject_rate',
    subjectId: 'maths',
    amount: 4550,
  });
});

it('publishes a fixed rate per hour for this subject (ADR-035)', async () => {
  const user = userEvent.setup();
  renderIn(editor);
  await user.click(await screen.findByRole('button', { name: 'Set its own rule' }));
  const form = within(screen.getByRole('form', { name: 'Set its own rule' }));
  await user.selectOptions(form.getByLabelText('Families pay'), 'fixed_rate');
  await user.clear(form.getByLabelText('Amount'));
  await user.type(form.getByLabelText('Amount'), '15');
  await user.type(form.getByLabelText(/Reason for the change/), 'Sri Lanka tutors');
  await user.click(form.getByRole('button', { name: 'Publish rule' }));
  expect(post).toHaveBeenCalledExactlyOnceWith('/billing/org-a/pricing/family-pricing', {
    effectiveFrom: '2026-12-14',
    reason: 'Sri Lanka tutors',
    currency: 'AUD',
    subjectId: 'maths',
    method: 'fixed_rate',
    amount: 1500,
  });
});

it('sets this subject’s rule in an enabled family currency (ADR-035 phase 3b)', async () => {
  const user = userEvent.setup();
  const family = (currency: string, enabled: boolean) => ({
    currency,
    academy: currency === 'AUD',
    enabled,
    roundingStepMinor: 100,
    roundingStepIsDefault: true,
    regional: false,
    familyCount: 0,
  });
  get.mockResolvedValue({
    ...overview,
    familyCurrencies: {
      academyCurrency: 'AUD',
      currencies: [family('AUD', true), family('LKR', true)],
      review: [],
    },
  });
  renderIn(editor);
  await user.selectOptions(await screen.findByLabelText('Pricing currency'), 'LKR');
  expect(
    screen.getByText(
      /No LKR rule for this subject yet\. Families billed in LKR pay the AUD rule/,
    ),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Set its own rule' }));
  const form = within(screen.getByRole('form', { name: 'Set its own rule' }));
  await user.selectOptions(form.getByLabelText('Families pay'), 'fixed_rate');
  await user.type(form.getByLabelText('Amount'), '5000');
  await user.type(form.getByLabelText(/Reason for the change/), 'Sri Lanka families');
  await user.click(form.getByRole('button', { name: 'Publish rule' }));
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/billing/org-a/pricing/family-pricing',
    expect.objectContaining({ currency: 'LKR', subjectId: 'maths', amount: 500000 }),
  );
});

it('publishes the tutor’s rate plus a percentage for this subject', async () => {
  const user = userEvent.setup();
  renderIn(editor);
  await user.click(await screen.findByRole('button', { name: 'Set its own rule' }));
  const form = within(screen.getByRole('form', { name: 'Set its own rule' }));
  await user.selectOptions(form.getByLabelText('Families pay'), 'plus_percent');
  await user.clear(form.getByLabelText('Amount'));
  await user.type(form.getByLabelText('Amount'), '20');
  await user.type(form.getByLabelText(/Reason for the change/), 'Standard split');
  await user.click(form.getByRole('button', { name: 'Publish rule' }));
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/billing/org-a/pricing/family-pricing',
    expect.objectContaining({ method: 'plus_percent', amount: 2000, subjectId: 'maths' }),
  );
});

it('shows the subject’s rule: the newer of a fixed rate and a margin', async () => {
  get.mockResolvedValue({
    ...overview,
    pricingDefaults: [
      ...overview.pricingDefaults,
      {
        ...row,
        id: 'old-margin',
        kind: 'subject_margin',
        subjectId: 'maths',
        amount: 1000,
        marginUnit: 'fixed',
        effectiveFrom: '2026-11-01',
      },
      {
        ...row,
        id: 'price',
        kind: 'subject_family_price',
        subjectId: 'maths',
        amount: 1500,
        marginUnit: null,
      },
    ],
  });
  const user = userEvent.setup();
  renderIn(editor);
  expect(await screen.findByText('AUD 15.00 an hour')).toBeVisible();
  expect(screen.getByText('Tutor rate + AUD 10.00 a lesson')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Change rule' }));
  const form = within(screen.getByRole('form', { name: 'Change rule' }));
  expect(form.getByLabelText('Families pay')).toHaveValue('fixed_rate');
  expect(form.getByLabelText('Amount')).toHaveValue(15);
});

it('shows only the details to people without billing settings access', async () => {
  renderIn(editor, ['settings.subjects', 'billing.view']);
  expect(await screen.findByRole('form', { name: 'Subject details' })).toBeVisible();
  expect(screen.queryByText('Default tutor rate')).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalled();
});

it('keeps a hidden subject’s prices read-only', async () => {
  items = [{ ...maths, isActive: false }];
  renderIn(editor);
  expect(await screen.findByText('Default tutor rate')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Set rate' })).not.toBeInTheDocument();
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
