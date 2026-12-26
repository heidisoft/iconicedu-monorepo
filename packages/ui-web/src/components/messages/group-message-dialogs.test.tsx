/* @vitest-environment jsdom */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GroupMessageOptionsVM } from '@iconicedu/shared-types';

import { AddPeopleDialog, LeaveGroupDialog } from './group-message-dialogs';

const OPTIONS: GroupMessageOptionsVM = {
  members: [
    { profileId: 'me', name: 'Me', kind: 'educator' },
    { profileId: 'staff', name: 'Sam', kind: 'staff' },
  ],
  candidates: [
    {
      profileId: 'kid',
      name: 'Nina',
      kind: 'child',
      problem: null,
      alsoAdds: ['Amal'],
    },
    {
      profileId: 'other',
      name: 'Omar',
      kind: 'guardian',
      problem: 'A group can hold one family.',
      alsoAdds: [],
    },
  ],
};

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
});

describe('AddPeopleDialog', () => {
  const setup = (addPeople = vi.fn(async () => {})) => {
    const onOpenChange = vi.fn();
    const loadOptions = vi.fn(async () => OPTIONS);
    render(
      <AddPeopleDialog
        open
        onOpenChange={onOpenChange}
        loadOptions={loadOptions}
        addPeople={addPeople}
      />,
    );
    return { addPeople, onOpenChange };
  };

  it('says who comes along and why someone can’t, then starts the group', async () => {
    const { addPeople, onOpenChange } = setup();
    expect(screen.getByText(/won’t see the messages/)).toBeInTheDocument();
    const nina = await screen.findByRole('option', { name: /Nina/ });
    expect(nina).toHaveTextContent('Student · Amal will be added too');
    const omar = screen.getByRole('option', { name: /Omar/ });
    expect(omar).toHaveTextContent('A group can hold one family.');
    expect(omar).toHaveAttribute('aria-disabled', 'true');

    const start = screen.getByRole('button', { name: 'Start group' });
    expect(start).toBeDisabled();
    await userEvent.click(nina);
    await userEvent.click(start);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(addPeople).toHaveBeenCalledWith(['kid']);
  });

  it('stays open with the reason when the API refuses', async () => {
    const { onOpenChange } = setup(
      vi.fn(async () => {
        throw new Error('You can only add people you can message directly.');
      }),
    );
    await userEvent.click(await screen.findByRole('option', { name: /Nina/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Start group' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/message directly/);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

it('leaves only after confirming, and explains a refusal', async () => {
  const leave = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error('One parent has to stay.'))
    .mockResolvedValueOnce();
  const onOpenChange = vi.fn();
  render(<LeaveGroupDialog open onOpenChange={onOpenChange} leave={leave} />);
  const confirm = screen.getByRole('button', { name: 'Leave group' });
  await userEvent.click(confirm);
  expect(await screen.findByRole('alert')).toHaveTextContent('One parent has to stay.');
  expect(onOpenChange).not.toHaveBeenCalled();
  await userEvent.click(confirm);
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});
