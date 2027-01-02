import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';

import type { AdminFamilyRow } from '@iconicedu/web/lib/admin/families';
import { RenameFamilyDialog, useFamilyActions } from './family-actions';

const archive = vi.fn();
const restore = vi.fn();
const rename = vi.fn();
vi.mock('@iconicedu/web/lib/api/admin-families', () => ({
  adminFamiliesApi: {
    archive: (...args: unknown[]) => archive(...args),
    restore: (...args: unknown[]) => restore(...args),
    rename: (...args: unknown[]) => rename(...args),
  },
}));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({ createApiClient: () => 'api' }));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));
const toastError = vi.fn();
vi.mock('@iconicedu/ui-web', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/ui-web')>()),
  toast: { success: vi.fn(), error: (message: string) => toastError(message) },
}));

const family = {
  familyId: 'family-1',
  displayName: 'Rivera family',
} as AdminFamilyRow;

beforeEach(() => vi.clearAllMocks());

it('saves a changed, trimmed name only', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(
    <RenameFamilyDialog
      family={family}
      saving={false}
      onCancel={vi.fn()}
      onSave={onSave}
    />,
  );
  const save = screen.getByRole('button', { name: 'Save' });
  expect(save).toBeDisabled();
  const input = screen.getByLabelText('Name');
  await user.clear(input);
  expect(save).toBeDisabled();
  await user.type(input, '  The   Riveras ');
  await user.click(save);
  expect(onSave).toHaveBeenCalledWith(family, 'The Riveras');
});

function Harness({ onChanged }: { onChanged: () => void }) {
  const actions = useFamilyActions('org-1', onChanged);
  return (
    <>
      <button onClick={() => actions.onArchive(family)}>archive</button>
      <button onClick={() => actions.onRestore(family)}>restore</button>
      {actions.dialogs}
    </>
  );
}

it('asks before archiving, then refreshes the list', async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  archive.mockResolvedValue({ changed: true });
  render(<Harness onChanged={onChanged} />);
  await user.click(screen.getByRole('button', { name: 'archive' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Archive Rivera family?');
  expect(archive).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Archive' }));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(archive).toHaveBeenCalledWith('api', 'org-1', 'family-1');
});

it('shows why the API refused, and leaves the list alone', async () => {
  const user = userEvent.setup();
  const onChanged = vi.fn();
  restore.mockRejectedValue(new Error('Family not found'));
  render(<Harness onChanged={onChanged} />);
  await user.click(screen.getByRole('button', { name: 'restore' }));
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Family not found'));
  expect(onChanged).not.toHaveBeenCalled();
});
