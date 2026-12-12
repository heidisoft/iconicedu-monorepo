import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { OrganizationGrants } from './organization-grants';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', async (load) => ({
  ...(await load<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

beforeEach(() => {
  vi.clearAllMocks();
  put.mockResolvedValue({ status: 'changed' });
});

const billingSwitch = () => screen.getByRole('switch', { name: 'Full billing access' });

it('grants and revokes billing access with the switch', async () => {
  get.mockResolvedValue({ accountIds: [] });
  const user = userEvent.setup();
  render(<OrganizationGrants orgId="org-a" accountId="staff-a" eligibleForBilling />);
  await waitFor(() => expect(billingSwitch()).toBeEnabled());
  expect(billingSwitch()).not.toBeChecked();

  await user.click(billingSwitch());
  await waitFor(() => expect(billingSwitch()).toBeChecked());
  expect(put).toHaveBeenLastCalledWith('/billing/org-a/staff/staff-a', { granted: true });

  await user.click(billingSwitch());
  await waitFor(() => expect(billingSwitch()).not.toBeChecked());
  expect(put).toHaveBeenLastCalledWith('/billing/org-a/staff/staff-a', {
    granted: false,
  });
});

it('only lets someone who is no longer staff lose access', async () => {
  get.mockResolvedValue({ accountIds: [] });
  const { unmount } = render(
    <OrganizationGrants orgId="org-a" accountId="parent-a" eligibleForBilling={false} />,
  );
  expect(
    await screen.findByText('Only owners, admins and staff can have billing access.'),
  ).toBeInTheDocument();
  expect(billingSwitch()).toBeDisabled();
  unmount();

  get.mockResolvedValue({ accountIds: ['former-staff'] });
  render(
    <OrganizationGrants
      orgId="org-a"
      accountId="former-staff"
      eligibleForBilling={false}
    />,
  );
  await waitFor(() => expect(billingSwitch()).toBeEnabled());
  expect(billingSwitch()).toBeChecked();
});

it('is read-only for someone who is not an owner, and keeps the switch on failure', async () => {
  get.mockRejectedValueOnce(new ApiHttpError(403, 'Forbidden'));
  const { unmount } = render(
    <OrganizationGrants orgId="org-a" accountId="staff-a" eligibleForBilling />,
  );
  expect(
    await screen.findByText('Only owners can change billing access.'),
  ).toBeInTheDocument();
  expect(billingSwitch()).toBeDisabled();
  unmount();

  get.mockResolvedValue({ accountIds: [] });
  put.mockRejectedValueOnce(
    new ApiHttpError(400, 'Active organization staff account required'),
  );
  const user = userEvent.setup();
  render(<OrganizationGrants orgId="org-a" accountId="staff-a" eligibleForBilling />);
  await waitFor(() => expect(billingSwitch()).toBeEnabled());
  await user.click(billingSwitch());
  expect(
    await screen.findByText('Active organization staff account required'),
  ).toBeInTheDocument();
  expect(billingSwitch()).not.toBeChecked();
});
