import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { TimezoneStep } from './timezone-step';
import { lightColors } from '@/lib/theme';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  Accuracy: { Lowest: 1 },
}));
jest.mock('./timezone-options', () => ({
  ...jest.requireActual('./timezone-options'),
  timezoneIds: () => ['UTC', 'America/New_York', 'Asia/Colombo'],
  deviceTimezone: () => 'Asia/Colombo',
}));

const setTimezone = jest.fn();
beforeEach(() => jest.clearAllMocks());

function Example({
  initial = 'Asia/Colombo',
  onTimezoneSelected,
  onLocationDetected,
}: {
  initial?: string;
  onTimezoneSelected?: (value: string) => void;
  onLocationDetected?: (value: unknown) => void;
}) {
  const [timezone, setValue] = useState(initial);
  return (
    <TimezoneStep
      timezone={timezone}
      colors={lightColors}
      onTimezoneSelected={onTimezoneSelected}
      onLocationDetected={onLocationDetected}
      setTimezone={(value) => {
        setTimezone(value);
        setValue(value);
      }}
    />
  );
}

it('confirms the phone time zone with its current local time and never asks for location', () => {
  render(<Example />);

  const summary = screen.getByTestId('onboarding-timezone-summary');
  expect(within(summary).getByText('Colombo')).toBeTruthy();
  expect(within(summary).getByText(/UTC\+05:30/)).toBeTruthy();
  expect(
    within(summary).getByText(/^It’s \d{1,2}:\d{2}\s?[AP]M there now$/),
  ).toBeTruthy();
  expect(screen.getByText(/We matched this to your phone’s clock/)).toBeTruthy();
  expect(screen.queryByText('Choose time zone')).toBeNull();
  expect(screen.queryByLabelText('Use my current location')).toBeNull();
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

it('offers a single change link that opens the picker with the phone time zone suggested first', () => {
  render(<Example initial="UTC" />);
  expect(screen.queryByText(/We matched this to your phone’s clock/)).toBeNull();

  fireEvent.press(screen.getByLabelText('Change time zone'));

  expect(screen.getByText('Choose time zone')).toBeTruthy();
  const rows = screen.getAllByRole('button', { name: /, UTC[+-]/ });
  expect(rows[0].props.accessibilityLabel).toMatch(/^Colombo, Suggested · Asia/);
  fireEvent.press(screen.getByLabelText('Close time zone picker'));
  expect(screen.queryByText('Choose time zone')).toBeNull();
  expect(setTimezone).not.toHaveBeenCalled();
});

it('searches city and IANA ID, saves the selected ID, and updates the summary', () => {
  const onTimezoneSelected = jest.fn();
  render(<Example onTimezoneSelected={onTimezoneSelected} />);
  fireEvent.press(screen.getByLabelText('Change time zone'));
  const search = screen.getByLabelText('Search city or time zone');
  fireEvent.changeText(search, 'America/New_York');
  expect(screen.queryAllByRole('button', { name: /^Colombo,/ })).toHaveLength(0);
  fireEvent.press(screen.getByRole('button', { name: /^New York, America, UTC/ }));

  expect(setTimezone).toHaveBeenCalledWith('America/New_York');
  expect(onTimezoneSelected).toHaveBeenCalledWith('America/New_York');
  expect(screen.queryByText('Choose time zone')).toBeNull();
  expect(
    within(screen.getByTestId('onboarding-timezone-summary')).getByText('New York'),
  ).toBeTruthy();
  expect(screen.getByText('Session times will show in this time zone.')).toBeTruthy();
});

it('falls back to an address hint when no timezone handler is given', () => {
  const onLocationDetected = jest.fn();
  render(<Example onLocationDetected={onLocationDetected} />);
  fireEvent.press(screen.getByLabelText('Change time zone'));
  fireEvent.press(screen.getByRole('button', { name: /^New York, America, UTC/ }));
  expect(onLocationDetected).toHaveBeenCalledWith({
    city: 'New York',
    countryCode: 'US',
    region: '',
    postalCode: '',
  });
});

it('asks the parent to choose when there is no time zone yet', () => {
  render(<Example initial="" />);
  expect(screen.queryByTestId('onboarding-timezone-summary')).toBeNull();
  fireEvent.press(screen.getByLabelText('Choose time zone'));
  expect(screen.getByLabelText('Close time zone picker')).toBeTruthy();
});
