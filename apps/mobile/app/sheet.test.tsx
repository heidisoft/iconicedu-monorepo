import React from 'react';
import { Platform, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { nativeSheetStore } from '@/lib/sheets/native-sheet-store';
import NativeSheetRoute from './sheet';
import { Stack } from 'expo-router';

let mockSheetKey: string | undefined;
const mockBack = jest.fn();
const mockRouter = {
  back: mockBack,
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
  replace: jest.fn(),
};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ sheetKey: mockSheetKey }),
  Stack: { Screen: jest.fn(() => null) },
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { card: '#fff', textMuted: '#777' } }),
}));

function openSheet(...args: Parameters<typeof nativeSheetStore.open>) {
  const key = nativeSheetStore.open(...args);
  mockSheetKey = String(key);
  return key;
}

beforeEach(() => {
  nativeSheetStore.reset();
  mockSheetKey = undefined;
  mockBack.mockReset();
  mockRouter.canGoBack.mockReturnValue(true);
  mockRouter.replace.mockReset();
});

it('renders the current sheet content', () => {
  openSheet(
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
  openSheet(
    { node: <Text>Body</Text>, dismissible: true, onUserDismiss },
    { push: jest.fn(), back: jest.fn() },
  );
  const view = render(<NativeSheetRoute />);
  act(() => view.unmount());
  expect(onUserDismiss).toHaveBeenCalledTimes(1);
});

it('changes the native detent and available layout height in place', () => {
  const key = openSheet(
    { node: <Text>Actions</Text>, dismissible: true },
    { push: jest.fn(), back: jest.fn() },
  );
  render(<NativeSheetRoute />);
  const options = () =>
    (Stack.Screen as unknown as jest.Mock).mock.calls.at(-1)[0].options;
  expect(options().sheetAllowedDetents).toBe('fitToContents');
  act(() =>
    nativeSheetStore.update(key, { fullScreen: true, node: <Text>Picker</Text> }),
  );
  expect(options().sheetAllowedDetents).toEqual([1]);
  expect(screen.getByTestId('native-sheet-route').props.style.flex).toBe(1);
  expect(screen.getByText('Picker')).toBeTruthy();
  expect(mockBack).not.toHaveBeenCalled();
});

describe('platform sheet surfaces and safe areas', () => {
  const originalPlatform = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalPlatform });
    jest.restoreAllMocks();
  });

  it.each(['ios', 'android'] as const)(
    'keeps the %s content surface transparent and clears system bars',
    (platform) => {
      Object.defineProperty(Platform, 'OS', { value: platform });
      jest
        .spyOn(require('react-native-safe-area-context'), 'useSafeAreaInsets')
        .mockReturnValue({ top: 24, bottom: 34, left: 12, right: 16 });
      const key = openSheet(
        { node: <Text>Options</Text>, dismissible: true },
        { push: jest.fn(), back: jest.fn() },
      );
      render(<NativeSheetRoute />);
      const style = () => screen.getByTestId('native-sheet-route').props.style;
      const options = () =>
        (Stack.Screen as unknown as jest.Mock).mock.calls.at(-1)[0].options;
      expect(style().backgroundColor).toBeUndefined();
      expect(style()).toMatchObject({
        paddingLeft: 12,
        paddingRight: 16,
        paddingBottom: platform === 'ios' ? 12 : 34,
      });
      expect(style().flex).toBeUndefined();
      expect(options().sheetCornerRadius).toBe(platform === 'ios' ? undefined : 28);
      expect(options().sheetShouldOverflowTopInset).toBe(false);
      expect(!!screen.queryByTestId('native-sheet-android-handle')).toBe(
        platform === 'android',
      );
      act(() => nativeSheetStore.update(key, { fullScreen: true }));
      expect(style()).toMatchObject({ flex: 1, paddingBottom: 34 });
    },
  );
});

it('keeps the parent route bound to its own content while another sheet opens', () => {
  const parentKey = openSheet(
    { node: <Text>Parent body</Text>, dismissible: true },
    { push: jest.fn(), back: jest.fn() },
  );
  render(<NativeSheetRoute />);
  act(() => {
    nativeSheetStore.open(
      { node: <Text>Child body</Text>, dismissible: true },
      { push: jest.fn(), back: jest.fn() },
    );
  });
  expect(screen.getByText('Parent body')).toBeTruthy();
  expect(screen.queryByText('Child body')).toBeNull();
  expect(nativeSheetStore.getEntry(parentKey)).not.toBeNull();
});

it('recovers an empty sheet opened without any navigation history', () => {
  mockRouter.canGoBack.mockReturnValue(false);
  render(<NativeSheetRoute />);
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  expect(mockBack).not.toHaveBeenCalled();
});

it('offers the medium and large detents for an expandable sheet', () => {
  openSheet(
    { node: <Text>Classroom info</Text>, dismissible: true, expandable: true },
    { push: jest.fn(), back: jest.fn() },
  );
  render(<NativeSheetRoute />);
  const options = (Stack.Screen as unknown as jest.Mock).mock.calls.at(-1)[0].options;
  expect(options.sheetAllowedDetents).toEqual([0.6, 1]);
  // The panel fills whichever detent it is at.
  expect(screen.getByTestId('native-sheet-route').props.style.flex).toBe(1);
});
