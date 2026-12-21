import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ChannelDirectoryEntryVM } from '@iconicedu/shared-types';
import { lightColors } from '@/lib/theme';
import { audienceWords, ChannelDirectoryList } from './channel-directory-list';

const entry = (over: Partial<ChannelDirectoryEntryVM>): ChannelDirectoryEntryVM =>
  ({
    channelId: 'c1',
    topic: 'Parents lounge',
    description: null,
    audienceKinds: ['guardian', 'staff'],
    memberCount: 1,
    isMember: false,
    ...over,
  }) as ChannelDirectoryEntryVM;

function renderList(
  entries: ChannelDirectoryEntryVM[],
  over: Record<string, jest.Mock> = {},
) {
  const props = {
    onJoin: jest.fn().mockResolvedValue(undefined),
    onLeave: jest.fn().mockResolvedValue(undefined),
    onOpen: jest.fn(),
    ...over,
  };
  render(<ChannelDirectoryList entries={entries} colors={lightColors} {...props} />);
  return props;
}

describe('audienceWords', () => {
  it('names the audience, or everyone when none or all are chosen', () => {
    expect(audienceWords(null)).toBe('anyone in the organization');
    expect(audienceWords(['guardian', 'educator', 'student', 'staff'])).toBe(
      'anyone in the organization',
    );
    expect(audienceWords(['staff', 'guardian'])).toBe('parents and staff');
  });
});

describe('ChannelDirectoryList', () => {
  it('says so when there is nothing to join', () => {
    renderList([]);
    expect(screen.getByText('There are no channels to join yet.')).toBeTruthy();
  });

  it('joins a channel the person is not in', async () => {
    const props = renderList([entry({})]);
    expect(screen.getByText('1 member · For parents and staff')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Join Parents lounge'));
    await waitFor(() => expect(props.onJoin).toHaveBeenCalledWith('c1'));
  });

  it('opens or leaves a joined channel', async () => {
    const props = renderList([entry({ isMember: true, memberCount: 4 })]);
    fireEvent.press(screen.getByLabelText('Open Parents lounge'));
    expect(props.onOpen).toHaveBeenCalledWith('c1');
    fireEvent.press(screen.getByLabelText('Leave Parents lounge'));
    await waitFor(() => expect(props.onLeave).toHaveBeenCalledWith('c1'));
  });

  it('shows an error when joining fails', async () => {
    renderList([entry({})], { onJoin: jest.fn().mockRejectedValue(new Error('no')) });
    fireEvent.press(screen.getByLabelText('Join Parents lounge'));
    expect(await screen.findByText('Could not join. Try again.')).toBeTruthy();
  });
});
