import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { EmojiPicker } from './emoji-picker';

const mockNativeSheet = jest.fn();
jest.mock('@/components/sheets/native-sheet', () => ({
  NativeSheet: (props: { fullScreen?: boolean; children: React.ReactNode }) => {
    mockNativeSheet(props);
    return props.children;
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
}));

describe('EmojiPicker', () => {
  it('opens as a compact, content-sized sheet instead of full screen', () => {
    render(<EmojiPicker visible onClose={jest.fn()} onEmojiSelect={jest.fn()} />);

    expect(mockNativeSheet).toHaveBeenCalledWith(
      expect.not.objectContaining({ fullScreen: true }),
    );
    const gridStyle = StyleSheet.flatten(
      screen.getByTestId('emoji-picker-grid').props.style,
    );
    expect(gridStyle.height).toBe(260);
  });
});
