import React from 'react';
import { Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';
import NativeSheetRoute from './sheet';

const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
  Stack: { Screen: () => null },
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { card: '#fff' } }),
}));

beforeEach(() => {
  nativeSheetStore.reset();
  mockBack.mockReset();
});

it('renders the current sheet content', () => {
  nativeSheetStore.open(
    { node: <Text>Sheet body</Text>, dismissible: true },
    { push: jest.fn(), back: jest.fn() },
  );
  render(<NativeSheetRoute />);
  expect(screen.getByText('Sheet body')).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

it('dismisses itself when there is nothing to show', () => {
  render(<NativeSheetRoute />);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

it('reports a swipe dismissal to the caller when it unmounts', () => {
  const onUserDismiss = jest.fn();
  nativeSheetStore.open(
    { node: <Text>Body</Text>, dismissible: true, onUserDismiss },
    { push: jest.fn(), back: jest.fn() },
  );
  const view = render(<NativeSheetRoute />);
  act(() => view.unmount());
  expect(onUserDismiss).toHaveBeenCalledTimes(1);
});
