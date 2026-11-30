import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';

jest.unmock('@/components/sheets/native-sheet');
const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { NativeSheet } = require('./native-sheet') as typeof import('./native-sheet');

function Owner({
  visible,
  label = 'Hello',
  onClose = jest.fn(),
  onDidDismiss,
}: {
  visible: boolean;
  label?: string;
  onClose?: () => void;
  onDidDismiss?: () => void;
}) {
  return (
    <NativeSheet visible={visible} onClose={onClose} onDidDismiss={onDidDismiss}>
      <Text>{label}</Text>
    </NativeSheet>
  );
}

const shownText = () =>
  (nativeSheetStore.getEntry()?.node as React.ReactElement<{ children: string }>)?.props
    .children;

beforeEach(() => {
  nativeSheetStore.reset();
  mockPush.mockReset();
  mockBack.mockReset();
});

it('presents the sheet route and keeps its content live', () => {
  const view = render(<Owner visible={false} />);
  expect(mockPush).not.toHaveBeenCalled();
  view.rerender(<Owner visible />);
  expect(mockPush).toHaveBeenCalledWith('/sheet');
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  view.rerender(<Owner visible label="Updated" />);
  expect(shownText()).toBe('Updated');
});

it('closing from code dismisses the route without reporting a user dismissal', () => {
  const onClose = jest.fn();
  const onDidDismiss = jest.fn();
  const view = render(<Owner visible onClose={onClose} onDidDismiss={onDidDismiss} />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  view.rerender(<Owner visible={false} onClose={onClose} onDidDismiss={onDidDismiss} />);
  expect(mockBack).toHaveBeenCalledTimes(1);
  act(() => nativeSheetStore.routeDidUnmount());
  expect(onClose).not.toHaveBeenCalled();
  expect(onDidDismiss).toHaveBeenCalledTimes(1);
});

it('a swipe-down dismissal tells the owner, which can open it again', () => {
  const onClose = jest.fn();
  const view = render(<Owner visible onClose={onClose} />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  act(() => nativeSheetStore.routeDidUnmount());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(mockBack).not.toHaveBeenCalled();
  view.rerender(<Owner visible={false} onClose={onClose} />);
  view.rerender(<Owner visible onClose={onClose} />);
  expect(mockPush).toHaveBeenCalledTimes(2);
});

it('a close before the route has mounted makes the route dismiss itself', () => {
  const onClose = jest.fn();
  const view = render(<Owner visible onClose={onClose} />);
  view.rerender(<Owner visible={false} onClose={onClose} />);
  expect(mockBack).not.toHaveBeenCalled();
  let shown = true;
  act(() => {
    shown = nativeSheetStore.routeDidMount();
  });
  expect(shown).toBe(false);
  act(() => nativeSheetStore.routeDidUnmount());
  // The owner closed it, so this isn't reported as the person dismissing it.
  expect(onClose).not.toHaveBeenCalled();
});

it('unmounting the owner closes its sheet', () => {
  const view = render(<Owner visible />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  view.unmount();
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('a second sheet replaces the first in place without stacking routes', () => {
  const firstClose = jest.fn();
  const firstGone = jest.fn();
  render(<Owner visible label="First" onClose={firstClose} onDidDismiss={firstGone} />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  render(<Owner visible label="Second" />);
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(shownText()).toBe('Second');
  expect(firstGone).toHaveBeenCalledTimes(1);
  expect(firstClose).not.toHaveBeenCalled();
});

it('the route closes itself when opened with nothing to show', () => {
  let shown = true;
  act(() => {
    shown = nativeSheetStore.routeDidMount();
  });
  expect(shown).toBe(false);
});
