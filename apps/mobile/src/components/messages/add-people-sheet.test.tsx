import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { GroupMessageOptionsVM } from '@iconicedu/shared-types';
import { lightColors } from '@/lib/theme';
import { AddPeopleSheet } from './add-people-sheet';

jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: ({
    visible,
    children,
  }: {
    visible: boolean;
    children: React.ReactNode;
  }) => (visible ? children : null),
}));

const OPTIONS: GroupMessageOptionsVM = {
  members: [
    { profileId: 'me', name: 'Me', kind: 'educator' },
    { profileId: 'staff', name: 'Sam', kind: 'staff' },
  ],
  candidates: [
    { profileId: 'kid', name: 'Nina', kind: 'child', problem: null, alsoAdds: ['Amal'] },
    {
      profileId: 'other',
      name: 'Omar',
      kind: 'guardian',
      problem: 'A group can hold one family.',
      alsoAdds: [],
    },
  ],
};

function setup(addPeople = jest.fn(async () => {})) {
  const onClose = jest.fn();
  render(
    <AddPeopleSheet
      visible
      onClose={onClose}
      colors={lightColors}
      loadOptions={async () => OPTIONS}
      addPeople={addPeople}
    />,
  );
  return { addPeople, onClose };
}

describe('AddPeopleSheet', () => {
  it('says who comes along and who can’t be added, then starts the group', async () => {
    const { addPeople, onClose } = setup();
    expect(await screen.findByText('Student · Amal will be added too')).toBeTruthy();
    expect(screen.getByText('A group can hold one family.')).toBeTruthy();
    expect(screen.getByTestId('add-people-other').props.accessibilityState).toMatchObject(
      {
        disabled: true,
      },
    );
    fireEvent.press(screen.getByTestId('add-people-start'));
    expect(addPeople).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('add-people-kid'));
    fireEvent.press(screen.getByText('Start group'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(addPeople).toHaveBeenCalledWith(['kid']);
  });

  it('keeps the sheet open with the reason when the API refuses', async () => {
    const { onClose } = setup(
      jest.fn(async () => {
        throw new Error('You can only add people you can message directly.');
      }),
    );
    fireEvent.press(await screen.findByTestId('add-people-kid'));
    fireEvent.press(screen.getByText('Start group'));
    expect(await screen.findByText(/message directly/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
