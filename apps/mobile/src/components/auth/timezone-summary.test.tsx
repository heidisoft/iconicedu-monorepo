import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { TimezoneSummary } from './timezone-summary';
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
  timezoneIds: () => ['UTC', 'America/New_York', 'Asia/Colombo', 'Europe/London'],
  deviceTimezone: () => 'Asia/Colombo',
}));

const onChange = jest.fn();
beforeEach(() => jest.clearAllMocks());

function Example({
  initial = 'Asia/Colombo',
  countryCode = 'LK',
}: {
  initial?: string;
  countryCode?: string;
}) {
  const [timezone, setValue] = useState(initial);
  return (
    <TimezoneSummary
      timezone={timezone}
      countryCode={countryCode}
      colors={lightColors}
      onChange={(value) => {
        onChange(value);
        setValue(value);
      }}
    />
  );
}

const summary = () => screen.getByTestId('onboarding-timezone-summary');

it('shows the class-time zone with its offset and local time without asking for location', () => {
  render(<Example />);

  expect(within(summary()).getByText('Class times')).toBeTruthy();
  expect(
    within(summary()).getByText(/^Colombo · UTC\+05:30 · \d{1,2}:\d{2}\s?[AP]M$/),
  ).toBeTruthy();
  expect(screen.getByLabelText('Change time zone')).toBeTruthy();
  expect(screen.queryByText(/isn’t used in the country above/)).toBeNull();
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

it('opens the picker with the phone time zone suggested first and keeps the value on close', () => {
  render(<Example initial="America/New_York" countryCode="" />);

  fireEvent.press(screen.getByLabelText('Change time zone'));
  // UTC counts as "no time zone" for the API, so it is never offered.
  expect(screen.queryByRole('button', { name: /^UTC,/ })).toBeNull();

  const rows = screen.getAllByRole('button', { name: /, UTC[+-]/ });
  expect(rows[0].props.accessibilityLabel).toMatch(/^Colombo, Suggested · Asia/);
  fireEvent.press(screen.getByLabelText('Close time zone picker'));
  expect(screen.queryByLabelText('Search city or time zone')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('searches by IANA ID, reports the choice, and updates the line', () => {
  render(<Example countryCode="US" />);
  fireEvent.press(screen.getByLabelText('Change time zone'));
  fireEvent.changeText(
    screen.getByLabelText('Search city or time zone'),
    'America/New_York',
  );
  expect(screen.queryAllByRole('button', { name: /^Colombo,/ })).toHaveLength(0);
  fireEvent.press(screen.getByRole('button', { name: /^New York, America, UTC/ }));

  expect(onChange).toHaveBeenCalledWith('America/New_York');
  expect(screen.queryByLabelText('Search city or time zone')).toBeNull();
  expect(within(summary()).getByText(/^New York · UTC/)).toBeTruthy();
});

it('highlights a time zone that is not used in the chosen country', () => {
  render(<Example initial="Europe/London" countryCode="LK" />);

  expect(
    screen.getByText(
      'Your phone is set to London time, which isn’t used in the country above. Class times will show in London time unless you change it.',
    ),
  ).toBeTruthy();
});

it('stays quiet when the country is not chosen yet or the zone is not country-specific', () => {
  const first = render(<Example initial="Europe/London" countryCode="" />);
  expect(screen.queryByText(/isn’t used in the country above/)).toBeNull();
  first.unmount();

  render(<Example initial="UTC" countryCode="LK" />);
  expect(screen.queryByText(/isn’t used in the country above/)).toBeNull();
});

it('asks the parent to choose when there is no time zone yet', () => {
  render(<Example initial="" />);
  expect(within(summary()).getByText('Not set')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Choose time zone'));
  expect(screen.getByLabelText('Close time zone picker')).toBeTruthy();
});
