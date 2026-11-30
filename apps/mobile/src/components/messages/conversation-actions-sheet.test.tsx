import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ConversationActionsSheet } from './conversation-actions-sheet';
import { lightColors } from '@/lib/theme';

const mockFetchMode = jest.fn();
const mockSetMode = jest.fn();
jest.mock('@/lib/api/queries', () => ({
  fetchConversationNotificationMode: (...args: unknown[]) => mockFetchMode(...args),
  setConversationNotificationMode: (...args: unknown[]) => mockSetMode(...args),
}));
jest.mock('@/lib/analytics/report-error', () => ({
  reportMobileObservedError: jest.fn(),
}));

const target = {
  orgId: 'org',
  profileId: 'me',
  scopeKind: 'channel' as const,
  scopeId: 'channel-1',
};

function renderSheet(
  props: Partial<React.ComponentProps<typeof ConversationActionsSheet>> = {},
) {
  const onAction = jest.fn();
  const onClose = jest.fn();
  render(
    <ConversationActionsSheet
      visible
      title="Alex Parent"
      actions={['mark-unread', 'notifications', 'hide', 'archive']}
      notificationTarget={target}
      colors={lightColors}
      onAction={onAction}
      onClose={onClose}
      {...props}
    />,
  );
  return { onAction, onClose };
}

beforeEach(() => {
  mockFetchMode.mockReset().mockResolvedValue({ mode: 'normal', mutedUntil: null });
  mockSetMode.mockReset().mockResolvedValue(undefined);
});

it('lists the tile actions and reports the one picked', async () => {
  const { onAction } = renderSheet();
  expect(screen.getByText('Alex Parent')).toBeTruthy();
  await waitFor(() => expect(screen.getByText('Normal')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Mark as unread'));
  expect(onAction).toHaveBeenCalledWith('mark-unread');
  fireEvent.press(screen.getByLabelText('Archive'));
  expect(onAction).toHaveBeenCalledWith('archive');
  expect(mockFetchMode).toHaveBeenCalledWith(target);
});

it('mutes from the notifications page and closes', async () => {
  const { onClose } = renderSheet();
  await waitFor(() => expect(screen.getByText('Normal')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Notifications'));
  expect(screen.getByLabelText('Normal').props.accessibilityState.selected).toBe(true);
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Mute for 8 hours'));
  });
  expect(mockSetMode).toHaveBeenCalledWith(
    expect.objectContaining({
      ...target,
      mode: 'muted_until',
      mutedUntil: expect.any(String),
    }),
  );
  expect(onClose).toHaveBeenCalled();
});

it('shows a muted conversation as muted and can go back to the menu', async () => {
  mockFetchMode.mockResolvedValue({ mode: 'muted_until_enabled', mutedUntil: null });
  renderSheet();
  await waitFor(() => expect(screen.getByText('Muted')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Notifications'));
  expect(
    screen.getByLabelText('Mute until I turn it back on').props.accessibilityState
      .selected,
  ).toBe(true);
  fireEvent.press(screen.getByLabelText('Back to conversation actions'));
  expect(screen.getByLabelText('Hide')).toBeTruthy();
});

it('keeps the sheet open and explains when saving fails', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockSetMode.mockRejectedValue(new Error('offline'));
  const { onClose } = renderSheet();
  await waitFor(() => expect(screen.getByText('Normal')).toBeTruthy());
  fireEvent.press(screen.getByLabelText('Notifications'));
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Mentions only'));
  });
  expect(alert).toHaveBeenCalledWith(
    'Unable to update notifications',
    'Please try again.',
  );
  expect(onClose).not.toHaveBeenCalled();
});

it('does not load notification settings when the row is not offered', () => {
  renderSheet({ actions: ['hide'] });
  expect(mockFetchMode).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('Notifications')).toBeNull();
});
