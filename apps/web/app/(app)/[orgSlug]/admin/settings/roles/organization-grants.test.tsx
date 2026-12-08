import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OrganizationGrants } from './organization-grants';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', async (load) => ({
  ...(await load<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

it('grants and revokes billing access for the selected account', async () => {
  get.mockResolvedValue({ accountIds: [] });
  put.mockResolvedValue({ status: 'changed' });
  const user = userEvent.setup();
  render(<OrganizationGrants orgId="org-a" accountId="staff-a" eligibleForBilling />);
  await user.type(await screen.findByLabelText('Reason'), 'Finance team');
  await user.click(screen.getByRole('button', { name: 'Grant billing access' }));
  expect(await screen.findByText('Billing access granted.')).toBeTruthy();
  expect(put).toHaveBeenLastCalledWith('/billing/org-a/staff/staff-a', {
    granted: true,
    reason: 'Finance team',
  });
  await user.type(screen.getByLabelText('Reason'), 'Role changed');
  await user.click(screen.getByRole('button', { name: 'Revoke billing access' }));
  expect(await screen.findByText('Billing access revoked.')).toBeTruthy();
  expect(put).toHaveBeenLastCalledWith('/billing/org-a/staff/staff-a', {
    granted: false,
    reason: 'Role changed',
  });
});
