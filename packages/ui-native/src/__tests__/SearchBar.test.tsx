import React from 'react';
import { Keyboard } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { SearchBar } from '@iconicedu/ui-native/components/SearchBar';

describe('SearchBar', () => {
  it('renders with placeholder', () => {
    render(<SearchBar value="" onChangeText={jest.fn()} placeholder="Search..." />);
    expect(screen.getByPlaceholderText('Search...')).toBeTruthy();
  });

  it('calls onChangeText when typing', () => {
    const onChangeText = jest.fn();
    render(<SearchBar value="" onChangeText={onChangeText} placeholder="Search..." />);
    fireEvent.changeText(screen.getByPlaceholderText('Search...'), 'test');
    expect(onChangeText).toHaveBeenCalledWith('test');
  });

  it('shows clear button when value is not empty', () => {
    render(<SearchBar value="test" onChangeText={jest.fn()} />);
    expect(screen.getByLabelText('Clear search')).toBeTruthy();
  });

  it('clears value when clear button pressed', () => {
    const onChangeText = jest.fn();
    render(<SearchBar value="test" onChangeText={onChangeText} />);
    fireEvent.press(screen.getByLabelText('Clear search'));
    expect(onChangeText).toHaveBeenCalledWith('');
  });

  it('does not show clear button when value is empty', () => {
    render(<SearchBar value="" onChangeText={jest.fn()} />);
    expect(screen.queryByLabelText('Clear search')).toBeNull();
  });

  it('shows Cancel while focused and hides it when not searching', () => {
    render(<SearchBar value="" onChangeText={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.queryByLabelText('Cancel search')).toBeNull();
    fireEvent(screen.getByPlaceholderText('Search...'), 'focus');
    expect(screen.getByLabelText('Cancel search')).toBeTruthy();
    fireEvent(screen.getByPlaceholderText('Search...'), 'blur');
    expect(screen.queryByLabelText('Cancel search')).toBeNull();
  });

  it('keeps Cancel while there is search text', () => {
    render(<SearchBar value="ada" onChangeText={jest.fn()} onCancel={jest.fn()} />);
    expect(screen.getByLabelText('Cancel search')).toBeTruthy();
  });

  it('Cancel clears the text, closes the keyboard and notifies', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const onChangeText = jest.fn();
    const onCancel = jest.fn();
    render(<SearchBar value="ada" onChangeText={onChangeText} onCancel={onCancel} />);
    fireEvent.press(screen.getByLabelText('Cancel search'));
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(dismiss).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });

  it('still calls focus and blur handlers passed in', () => {
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    render(
      <SearchBar value="" onChangeText={jest.fn()} onFocus={onFocus} onBlur={onBlur} />,
    );
    fireEvent(screen.getByPlaceholderText('Search...'), 'focus');
    fireEvent(screen.getByPlaceholderText('Search...'), 'blur');
    expect(onFocus).toHaveBeenCalled();
    expect(onBlur).toHaveBeenCalled();
  });
});
