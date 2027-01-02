// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { StaffHandoverVM } from '@iconicedu/shared-types';
import { HandoverReminderFor } from './handover-reminder';
import { StaffAwayEditor } from './staff-away-editor';
import { StaffHandover } from './staff-handover';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => api }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const item = (n: number, name: string) => ({
  assignmentId: `s${n}`,
  targetId: `t${n}`,
  name,
  role: 'lead' as const,
});
const work: StaffHandoverVM = {
  displayName: 'Lee',
  families: [item(1, 'Rivera family'), item(2, 'Khan family')],
  classrooms: [item(3, 'Algebra')],
  requests: [
    { id: 'r1', familyIds: ['t1'], confidential: false },
    { id: 'r2', familyIds: ['t2'], confidential: false },
    { id: 'r3', familyIds: [], confidential: false },
  ],
};
const person = (id: string, displayName: string, permissions = ['support.answer']) => ({
  accountId: `${id}-account`,
  profileId: id,
  displayName,
  avatarUrl: null,
  permissions,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockImplementation(async (path: string) =>
    path.endsWith('/candidates')
      ? [person('lee', 'Lee'), person('sam', 'Sam'), person('ada', 'Ada', [])]
      : work,
  );
});

const openHandover = async () => {
  const user = userEvent.setup();
  render(<StaffHandover orgId="o" accountId="lee-account" />);
  await user.click(screen.getByRole('button', { name: 'Hand over…' }));
  await screen.findByRole('form', { name: 'Hand over' });
  return user;
};

it('says what will move, and moves a family’s requests with it', async () => {
  const user = await openHandover();
  expect(
    screen.getByText(/Will move: 2 families, 1 classroom, 3 open support requests/),
  ).toBeVisible();
  // Nobody hands over to themselves.
  expect(screen.queryByRole('option', { name: 'Lee' })).toBeNull();

  await user.click(screen.getByLabelText(/Khan family/));
  expect(
    screen.getByText(/1 family, 1 classroom, 2 open support requests/),
  ).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Hand over to'), 'sam');
  api.post.mockResolvedValue({ families: 1, classrooms: 1, requests: 2 });
  await user.click(screen.getByRole('button', { name: 'Hand over' }));
  expect(api.post).toHaveBeenCalledWith('/staff-assignments/handover', {
    orgId: 'o',
    accountId: 'lee-account',
    toProfileId: 'sam',
    assignmentIds: ['s1', 's3'],
    requestIds: ['r1', 'r3'],
  });
});

it('won’t give requests to someone who can’t answer them, only the rest', async () => {
  const user = await openHandover();
  await user.selectOptions(screen.getByLabelText('Hand over to'), 'ada');
  expect(screen.getByText(/Ada’s role can’t answer support questions/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Hand over' })).toBeDisabled();
  await user.click(screen.getByLabelText(/Rivera family/));
  await user.click(screen.getByLabelText(/Khan family/));
  await user.click(screen.getByLabelText(/1 other open support request/));
  expect(screen.getByRole('button', { name: 'Hand over' })).toBeEnabled();
});

it('shows what there is now when it changed meanwhile', async () => {
  const user = await openHandover();
  await user.selectOptions(screen.getByLabelText('Hand over to'), 'sam');
  api.post.mockRejectedValue(
    Object.assign(new Error('What they look after has changed.'), { status: 409 }),
  );
  api.get.mockImplementation(async (path: string) =>
    path.endsWith('/candidates') ? [person('sam', 'Sam')] : { ...work, families: [] },
  );
  await user.click(screen.getByRole('button', { name: 'Hand over' }));
  expect(await screen.findByText('What they look after has changed.')).toBeVisible();
  expect(screen.queryByText('Rivera family')).toBeNull();
});

it('adds and removes days away', async () => {
  const user = userEvent.setup();
  render(
    <StaffAwayEditor
      orgId="o"
      initial={[{ id: 'w1', from: '2026-12-24', to: '2027-01-02' }]}
    />,
  );
  api.delete.mockResolvedValue([]);
  await user.click(
    screen.getByRole('button', { name: 'Remove Dec 24, 2026 to Jan 2, 2027' }),
  );
  expect(api.delete).toHaveBeenCalledWith('/staff-assignments/away/w1?orgId=o');
  await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull());

  await user.type(screen.getByLabelText('First day away'), '2030-01-10');
  expect(screen.getByLabelText('Last day away')).toHaveValue('2030-01-10');
  api.post.mockResolvedValue([{ id: 'w2', from: '2030-01-10', to: '2030-01-10' }]);
  await user.click(screen.getByRole('button', { name: 'Add time away' }));
  expect(api.post).toHaveBeenCalledWith('/staff-assignments/away', {
    orgId: 'o',
    accountId: undefined,
    from: '2030-01-10',
    to: '2030-01-10',
  });
  expect(await screen.findByText('Jan 10, 2030')).toBeVisible();
});

it('offers a handover before someone with work is removed, and is quiet otherwise', async () => {
  const left = { families: [{}, {}], classrooms: null, away: [], canAssign: true };
  api.get.mockResolvedValueOnce(left);
  const { rerender, container } = render(
    <HandoverReminderFor orgId="o" orgSlug="i" accountId="a1" />,
  );
  expect(await screen.findByText(/They look after 2 families/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Hand over first' })).toHaveAttribute(
    'href',
    '/i/admin/users/a1?tab=assignments',
  );
  api.get.mockRejectedValueOnce(new Error('off'));
  rerender(<HandoverReminderFor key="2" orgId="o" orgSlug="i" accountId="a2" />);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(container).toBeEmptyDOMElement();
});
