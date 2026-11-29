import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import {
  CurrentLocationButton,
  LOCATION_LOOKUP_TIMEOUT_MS,
} from './current-location-button';
import { lightColors } from '@/lib/theme';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  Accuracy: { Lowest: 1 },
}));

const onDetected = jest.fn();
const granted = { status: 'granted' } as Location.LocationPermissionResponse;
const position = { coords: { latitude: 1, longitude: 2 } } as Location.LocationObject;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
});

it('does not ask for permission until the parent taps it', () => {
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

it('fills in the address from the current location', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue(position);
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([
    {
      city: 'Colombo',
      region: 'Western',
      postalCode: '00000',
      isoCountryCode: 'LK',
      timezone: 'Asia/Colombo',
    } as Location.LocationGeocodedAddress,
  ]);
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);

  fireEvent.press(screen.getByLabelText('Use my current location'));

  expect(
    await screen.findByText(
      'Filled in from your current location. Check the details below.',
    ),
  ).toBeTruthy();
  expect(onDetected).toHaveBeenCalledWith({
    city: 'Colombo',
    region: 'Western',
    postalCode: '00000',
    countryCode: 'LK',
    timezone: 'Asia/Colombo',
  });
});

it('explains denied access and offers Settings when it cannot ask again', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({
    status: 'denied',
    canAskAgain: false,
  } as Location.LocationPermissionResponse);
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);

  fireEvent.press(screen.getByLabelText('Use my current location'));

  expect(
    await screen.findByText('Location access is off. You can type your address below.'),
  ).toBeTruthy();
  expect(screen.getByLabelText('Open location settings')).toBeTruthy();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(onDetected).not.toHaveBeenCalled();
});

it('stops waiting for a slow GPS fix and lets the parent type instead', async () => {
  jest.useFakeTimers();
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
  jest
    .mocked(Location.getCurrentPositionAsync)
    .mockImplementation(() => new Promise(() => undefined));
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);

  fireEvent.press(screen.getByLabelText('Use my current location'));
  await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalled());
  expect(screen.getByLabelText('Finding your location')).toBeTruthy();
  await act(async () => {
    jest.advanceTimersByTime(LOCATION_LOOKUP_TIMEOUT_MS);
  });

  expect(
    screen.getByText('We couldn’t find your location. You can type your address below.'),
  ).toBeTruthy();
  expect(screen.queryByLabelText('Finding your location')).toBeNull();
  expect(onDetected).not.toHaveBeenCalled();
});

it('treats an empty address lookup as unavailable', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue(position);
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([]);
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);

  fireEvent.press(screen.getByLabelText('Use my current location'));

  expect(
    await screen.findByText(
      'We couldn’t find your location. You can type your address below.',
    ),
  ).toBeTruthy();
  expect(onDetected).not.toHaveBeenCalled();
});
