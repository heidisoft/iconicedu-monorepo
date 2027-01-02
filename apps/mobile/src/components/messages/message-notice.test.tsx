import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { MessageVM } from '@iconicedu/shared-types';
import { lightColors } from '@/lib/theme';
import {
  MessageNotice,
  MessageNoticeContext,
  type MessageNoticeActions,
} from './message-notice';
import { AnnouncementOptions } from './announcement-options';

const message = (notice: Partial<NonNullable<MessageVM['notice']>> = {}) =>
  ({
    ids: { id: 'm1', orgId: 'org' },
    core: { sender: { ids: { id: 'staff' } } },
    notice: {
      urgent: false,
      asksAcknowledgement: true,
      acknowledgedByMe: false,
      acknowledgedCount: 0,
      ...notice,
    },
  }) as unknown as MessageVM;

function setup(item: MessageVM, actions: Partial<MessageNoticeActions> = {}) {
  const value: MessageNoticeActions = {
    currentProfileId: 'parent',
    canAcknowledge: true,
    canSeeWho: () => false,
    acknowledge: jest.fn(async () => {}),
    listAcknowledgements: jest.fn(async () => ({
      messageId: 'm1',
      memberCount: 3,
      people: [{ profileId: 'p', displayName: 'Pat Parent', acknowledgedAt: 'now' }],
    })),
    ...actions,
  };
  render(
    <MessageNoticeContext.Provider value={value}>
      <MessageNotice message={item} colors={lightColors} />
    </MessageNoticeContext.Provider>,
  );
  return value;
}

describe('MessageNotice', () => {
  it('marks an urgent announcement', () => {
    setup(message({ urgent: true, asksAcknowledgement: false }));
    expect(screen.getByText('⚠ Urgent')).toBeTruthy();
  });

  it('lets a member confirm they read it', async () => {
    const actions = setup(message());
    fireEvent.press(screen.getByText('I’ve read this'));
    await waitFor(() => expect(actions.acknowledge).toHaveBeenCalledWith('m1', true));
    expect(screen.getByText('✓ You’ve read this')).toBeTruthy();
    expect(screen.getByText('1 person has read this')).toBeTruthy();
  });

  it('shows the poster who read it, and never asks them to confirm', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    setup(message(), { currentProfileId: 'staff', canSeeWho: () => true });
    expect(screen.queryByText('I’ve read this')).toBeNull();
    fireEvent.press(screen.getByText('0 people have read this'));
    await waitFor(() =>
      expect(alert).toHaveBeenCalledWith('1 of 3 members', 'Pat Parent'),
    );
  });

  it('does not let watching staff confirm', () => {
    setup(message(), { canAcknowledge: false });
    expect(screen.queryByText('I’ve read this')).toBeNull();
  });
});

describe('AnnouncementOptions', () => {
  it('reports each switch', () => {
    const onChange = jest.fn();
    render(
      <AnnouncementOptions
        value={{ urgent: false, askAcknowledgement: false }}
        onChange={onChange}
        colors={lightColors}
      />,
    );
    fireEvent(screen.getByLabelText('Urgent'), 'valueChange', true);
    expect(onChange).toHaveBeenCalledWith({ urgent: true, askAcknowledgement: false });
  });
});
