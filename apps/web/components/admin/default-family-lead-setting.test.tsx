// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { DefaultFamilyLeadSetting } from './default-family-lead-setting';

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => api }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const person = (id: string, displayName: string, permissions = ['support.answer']) => ({
  accountId: `${id}-account`,
  profileId: id,
  displayName,
  avatarUrl: null,
  permissions,
});
const chosen = (id: string, displayName: string, active = true) => ({
  lead: { profileId: id, displayName, avatarUrl: null, active },
  canAssign: true,
});
let current: unknown;

beforeEach(() => {
  vi.resetAllMocks();
  current = { lead: null, canAssign: true };
  api.get.mockImplementation(async (path: string) =>
    path.endsWith('/candidates')
      ? [person('lee', 'Lee'), person('ada', 'Ada', [])]
      : current,
  );
});
const field = () => screen.findByLabelText('Lead for new families');

it('is nobody until someone is chosen, and can be turned off again', async () => {
  const user = userEvent.setup();
  render(<DefaultFamilyLeadSetting orgId="o" />);
  expect(await field()).toHaveValue('');
  api.put.mockResolvedValueOnce(chosen('lee', 'Lee'));
  await user.selectOptions(await field(), 'Lee');
  expect(api.put).toHaveBeenCalledWith('/staff-assignments/default-lead', {
    orgId: 'o',
    profileId: 'lee',
  });
  await waitFor(async () => expect(await field()).toHaveValue('lee'));
  api.put.mockResolvedValueOnce({ lead: null, canAssign: true });
  await user.selectOptions(await field(), '');
  expect(api.put).toHaveBeenLastCalledWith('/staff-assignments/default-lead', {
    orgId: 'o',
    profileId: null,
  });
});

it('warns about someone who can’t answer support, or can’t act', async () => {
  current = chosen('ada', 'Ada');
  const { unmount } = render(<DefaultFamilyLeadSetting orgId="o" />);
  expect(await screen.findByText(/Ada’s role is missing/)).toBeInTheDocument();
  unmount();
  current = chosen('gone', 'Gil', false);
  render(<DefaultFamilyLeadSetting orgId="o" />);
  expect(await screen.findByText(/Gil can’t act now/)).toBeInTheDocument();
  expect(await field()).toHaveValue('gone');
});

it('keeps the saved choice when a change is refused', async () => {
  const user = userEvent.setup();
  render(<DefaultFamilyLeadSetting orgId="o" />);
  api.put.mockRejectedValueOnce(new Error('Not allowed'));
  await user.selectOptions(await field(), 'Lee');
  expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
  expect(await field()).toHaveValue('');
});

it('only shows the choice to someone who can’t assign', async () => {
  current = { ...chosen('lee', 'Lee'), canAssign: false };
  render(<DefaultFamilyLeadSetting orgId="o" />);
  expect(await screen.findByText('Lee')).toBeInTheDocument();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(api.get).toHaveBeenCalledTimes(1);
});
