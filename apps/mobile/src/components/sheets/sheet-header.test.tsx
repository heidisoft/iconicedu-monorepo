import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { SheetHeader } from './option-sheet';
import { lightColors as colors } from '@/lib/theme';
import { SHEET_TITLE_TEXT } from '@/lib/sheets/sheet-typography';

describe('SheetHeader', () => {
  it('uses the shared centred title type', () => {
    render(<SheetHeader title="Choose an emoji" colors={colors} />);
    const title = screen.getByRole('header');
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({
      fontSize: SHEET_TITLE_TEXT.fontSize,
      fontWeight: SHEET_TITLE_TEXT.fontWeight,
    });
    expect(title.props.style).toBeTruthy();
  });

  it('renders a 44pt close button with the given label', () => {
    const onClose = jest.fn();
    render(
      <SheetHeader
        title="Pinned messages"
        onClose={onClose}
        closeAccessibilityLabel="Close pinned messages"
        colors={colors}
      />,
    );
    const close = screen.getByLabelText('Close pinned messages');
    expect(StyleSheet.flatten(close.props.style)).toMatchObject({
      minWidth: 44,
      minHeight: 44,
    });
    fireEvent.press(close);
    expect(onClose).toHaveBeenCalled();
  });

  it('prefers back over close and can disable it', () => {
    const onBack = jest.fn();
    render(
      <SheetHeader
        title="Notifications"
        onBack={onBack}
        onClose={jest.fn()}
        buttonDisabled
        colors={colors}
      />,
    );
    expect(screen.queryByLabelText('Close')).toBeNull();
    fireEvent.press(screen.getByLabelText('Back'));
    expect(onBack).not.toHaveBeenCalled();
  });

  it('shows a trailing action and drops side padding when flush', () => {
    render(
      <SheetHeader title="Phone" flush trailing={<Text>Save</Text>} colors={colors} />,
    );
    expect(screen.getByText('Save')).toBeTruthy();
    expect(
      StyleSheet.flatten(screen.getByTestId('sheet-header').props.style),
    ).toMatchObject({ paddingHorizontal: 0 });
  });
});
