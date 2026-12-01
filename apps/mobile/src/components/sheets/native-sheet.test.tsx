import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';

jest.unmock('@/components/sheets/native-sheet');
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismiss = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, dismiss: mockDismiss }),
}));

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
  mockDismiss.mockReset();
});

it('presents the sheet route and keeps its content live', () => {
  const view = render(<Owner visible={false} />);
  expect(mockPush).not.toHaveBeenCalled();
  view.rerender(<Owner visible />);
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/sheet' }));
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

it('a nested sheet preserves its parent and restores it on dismissal', () => {
  const firstGone = jest.fn();
  render(<Owner visible label="First" onDidDismiss={firstGone} />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  const parentKey = nativeSheetStore.getEntry()?.key;
  render(<Owner visible label="Second" />);
  expect(mockPush).toHaveBeenCalledTimes(2);
  expect(shownText()).toBe('Second');
  expect(firstGone).not.toHaveBeenCalled();
  act(() => {
    nativeSheetStore.routeDidMount();
    nativeSheetStore.routeDidUnmount();
  });
  expect(nativeSheetStore.getEntry()?.key).toBe(parentKey);
  expect(shownText()).toBe('First');
});

it('the route closes itself when opened with nothing to show', () => {
  let shown = true;
  act(() => {
    shown = nativeSheetStore.routeDidMount();
  });
  expect(shown).toBe(false);
});

it('expands an existing sheet without navigating or dismissing it', () => {
  const onClose = jest.fn();
  const view = render(
    <NativeSheet visible onClose={onClose}>
      <Text>Actions</Text>
    </NativeSheet>,
  );
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  const key = nativeSheetStore.getEntry()?.key;
  view.rerender(
    <NativeSheet visible fullScreen onClose={onClose}>
      <Text>Picker</Text>
    </NativeSheet>,
  );
  expect(nativeSheetStore.getEntry()).toMatchObject({ key, fullScreen: true });
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockBack).not.toHaveBeenCalled();
  view.rerender(
    <NativeSheet visible onClose={onClose}>
      <Text>Actions</Text>
    </NativeSheet>,
  );
  expect(nativeSheetStore.getEntry()).toMatchObject({ key, fullScreen: false });
  expect(onClose).not.toHaveBeenCalled();
});

it('keeps parent updates addressed to their own route while a picker is open', () => {
  const parent = render(<Owner visible label="Parent" />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  const parentKey = nativeSheetStore.getEntry()!.key;
  render(<Owner visible label="Picker" />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  const childKey = nativeSheetStore.getEntry()!.key;
  parent.rerender(<Owner visible label="Updated parent" />);
  expect(nativeSheetStore.getEntry()?.key).toBe(childKey);
  expect(
    (
      nativeSheetStore.getEntry(parentKey)?.node as React.ReactElement<{
        children: string;
      }>
    ).props.children,
  ).toBe('Updated parent');
  act(() => {
    nativeSheetStore.routeDidUnmount(childKey);
  });
  expect(shownText()).toBe('Updated parent');
});

it('closes the parent and its child together without leaving an orphan route', () => {
  const parent = render(<Owner visible label="Parent" />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  render(<Owner visible label="Picker" />);
  act(() => {
    nativeSheetStore.routeDidMount();
  });
  parent.rerender(<Owner visible={false} />);
  expect(mockDismiss).toHaveBeenCalledWith(2);
  expect(mockBack).not.toHaveBeenCalled();
});

it('presents full-screen sheets on the large-detent route from the start', () => {
  function FullOwner({ visible }: { visible: boolean }) {
    return (
      <NativeSheet visible={visible} onClose={jest.fn()} fullScreen>
        <Text>Form</Text>
      </NativeSheet>
    );
  }
  const view = render(<FullOwner visible={false} />);
  view.rerender(<FullOwner visible />);
  expect(mockPush).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: '/sheet-full' }),
  );
});

it('presents expandable sheets at the medium detent route from the start', () => {
  function PanelOwner({ visible }: { visible: boolean }) {
    return (
      <NativeSheet visible={visible} onClose={jest.fn()} expandable>
        <Text>Panel</Text>
      </NativeSheet>
    );
  }
  const view = render(<PanelOwner visible={false} />);
  view.rerender(<PanelOwner visible />);
  expect(mockPush).toHaveBeenCalledWith(
    expect.objectContaining({ pathname: '/sheet-expandable' }),
  );
  expect(nativeSheetStore.getEntry()).toMatchObject({ expandable: true });
});
