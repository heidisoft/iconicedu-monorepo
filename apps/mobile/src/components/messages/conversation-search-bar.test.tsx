import React from 'react';
import { Keyboard } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ConversationSearchBar } from './conversation-search-bar';
import { lightColors } from '@/lib/theme';

function setup(
  value = '',
  handlers: Partial<React.ComponentProps<typeof ConversationSearchBar>> = {},
) {
  const props = {
    value,
    onChangeText: jest.fn(),
    onFocusChange: jest.fn(),
    onCancel: jest.fn(),
    colors: lightColors,
    accessibilityLabel: 'Search conversations',
    ...handlers,
  };
  render(<ConversationSearchBar {...props} />);
  return props;
}

it('uses theme colours for the field, text and placeholder', () => {
  setup();
  const input = screen.getByLabelText('Search conversations');
  expect(input.props.placeholder).toBe('Search');
  expect(input.props.placeholderTextColor).toBe(lightColors.textMuted);
  expect(input.props.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ color: lightColors.text })]),
  );
});

it('shows clear and Cancel only while searching', () => {
  const props = setup();
  expect(screen.queryByLabelText('Clear search')).toBeNull();
  expect(screen.queryByLabelText('Cancel search')).toBeNull();
  fireEvent(screen.getByLabelText('Search conversations'), 'focus');
  expect(props.onFocusChange).toHaveBeenCalledWith(true);
  expect(screen.getByLabelText('Cancel search')).toBeTruthy();
});

it('clears the text with ×', () => {
  const props = setup('ada');
  fireEvent.press(screen.getByLabelText('Clear search'));
  expect(props.onChangeText).toHaveBeenCalledWith('');
});

it('Cancel clears, closes the keyboard and reports it', () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  const props = setup('ada');
  fireEvent.press(screen.getByLabelText('Cancel search'));
  expect(props.onChangeText).toHaveBeenCalledWith('');
  expect(dismiss).toHaveBeenCalled();
  expect(props.onFocusChange).toHaveBeenLastCalledWith(false);
  expect(props.onCancel).toHaveBeenCalled();
});
