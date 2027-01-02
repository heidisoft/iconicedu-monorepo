import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { MessageVM } from '@iconicedu/shared-types';
import {
  MessageNotice,
  MessageNoticeContext,
  type MessageNoticeActions,
} from './message-notice';

const message = (notice: Partial<NonNullable<MessageVM['notice']>> = {}) =>
  ({
    ids: { id: 'm1', orgId: 'org' },
    core: { sender: { ids: { id: 'staff' } } },
    notice: {
      urgent: false,
      asksAcknowledgement: true,
      acknowledgedByMe: false,
      acknowledgedCount: 2,
      ...notice,
    },
  }) as unknown as MessageVM;

function renderWith(item: MessageVM, actions: Partial<MessageNoticeActions> = {}) {
  const value: MessageNoticeActions = {
    currentProfileId: 'parent',
    canAcknowledge: true,
    canSeeWho: () => false,
    acknowledge: vi.fn(async () => {}),
    listAcknowledgements: vi.fn(async () => ({
      messageId: 'm1',
      memberCount: 5,
      people: [{ profileId: 'p', displayName: 'Pat Parent', acknowledgedAt: 'now' }],
    })),
    ...actions,
  };
  render(
    <MessageNoticeContext.Provider value={value}>
      <MessageNotice message={item} />
    </MessageNoticeContext.Provider>,
  );
  return value;
}

it('marks an urgent announcement', () => {
  renderWith(message({ urgent: true, asksAcknowledgement: false }));
  expect(screen.getByText('Urgent')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('lets a member confirm, and take it back', async () => {
  const actions = renderWith(message());
  fireEvent.click(screen.getByRole('button', { name: 'I’ve read this' }));
  await waitFor(() => expect(actions.acknowledge).toHaveBeenCalledWith('m1', true));
  expect(screen.getByRole('button', { name: 'You’ve read this' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByText('3 people have read this')).toBeInTheDocument();
});

it('puts a confirmation back when saving fails', async () => {
  renderWith(message(), {
    acknowledge: vi.fn(async () => Promise.reject(new Error('x'))),
  });
  fireEvent.click(screen.getByRole('button', { name: 'I’ve read this' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  expect(screen.getByRole('button', { name: 'I’ve read this' })).toBeInTheDocument();
});

it('shows the poster who has read it, and never asks them to confirm', async () => {
  renderWith(message(), { currentProfileId: 'staff', canSeeWho: () => true });
  expect(screen.queryByRole('button', { name: 'I’ve read this' })).toBeNull();
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: '2 people have read this' }));
  expect(await screen.findByText('Pat Parent')).toBeInTheDocument();
  expect(screen.getByText('1 of 5 members')).toBeInTheDocument();
});

it('does not let watching staff confirm', () => {
  renderWith(message(), { canAcknowledge: false });
  expect(screen.queryByRole('button', { name: 'I’ve read this' })).toBeNull();
});
