import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ScheduleDateTimePicker } from './schedule-date-time-picker';

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  const Picker = ({ testID }: { testID?: string }) => <View testID={testID} />;
  return {
    __esModule: true,
    default: Picker,
    DateTimePickerAndroid: { open: jest.fn() },
  };
});

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: require('@/lib/theme').lightColors }),
}));

describe('ScheduleDateTimePicker (iOS)', () => {
  const originalOS = Platform.OS;
  beforeAll(() => {
    Platform.OS = 'ios';
  });
  afterAll(() => {
    Platform.OS = originalOS;
  });

  it('shows the date and time spinners in a native sheet', () => {
    render(
      <ScheduleDateTimePicker
        visible
        initialDate={new Date('2026-12-01T09:30:00')}
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );
    expect(screen.getByTestId('native-sheet')).toBeTruthy();
    expect(screen.getByText('Schedule send')).toBeTruthy();
    expect(screen.getByTestId('schedule-date-picker')).toBeTruthy();
    expect(screen.getByTestId('schedule-time-picker')).toBeTruthy();
  });

  it('confirms the picked date and time', () => {
    const onConfirm = jest.fn();
    const initialDate = new Date('2026-12-01T09:30:00');
    render(
      <ScheduleDateTimePicker
        visible
        initialDate={initialDate}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.press(screen.getByLabelText('Confirm scheduled time'));
    expect(onConfirm).toHaveBeenCalledWith(initialDate);
  });

  it('cancels from the header close and the Cancel button', () => {
    const onCancel = jest.fn();
    render(<ScheduleDateTimePicker visible onCancel={onCancel} onConfirm={jest.fn()} />);
    fireEvent.press(screen.getByLabelText('Close scheduling'));
    fireEvent.press(screen.getByLabelText('Cancel scheduling'));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('renders nothing while hidden', () => {
    render(
      <ScheduleDateTimePicker
        visible={false}
        onCancel={jest.fn()}
        onConfirm={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('native-sheet')).toBeNull();
  });
});
