import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Keyboard, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import {
  CurrentLocationButton,
  LOCATION_LOOKUP_TIMEOUT_MS,
} from './current-location-button';
import { lightColors } from '@/lib/theme';

jest.mock('expo-location', () => ({
  hasServicesEnabledAsync: jest.fn(),
  enableNetworkProviderAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  Accuracy: { Lowest: 1, Low: 2 },
}));

const onDetected = jest.fn();
const granted = { status: 'granted' } as Location.LocationPermissionResponse;
const position = { coords: { latitude: 1, longitude: 2 } } as Location.LocationObject;
const colombo = {
  city: 'Colombo',
  region: 'Western',
  postalCode: '00000',
  isoCountryCode: 'LK',
  timezone: 'Asia/Colombo',
} as Location.LocationGeocodedAddress;
const originalOS = Platform.OS;

function setPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

function renderButton() {
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);
  fireEvent.press(screen.getByLabelText('Use my current location'));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  setPlatform('ios');
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(true);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue(position);
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([colombo]);
});

afterAll(() => setPlatform(originalOS));

it('does not ask for permission until the parent taps it', () => {
  render(<CurrentLocationButton onDetected={onDetected} colors={lightColors} />);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.hasServicesEnabledAsync).not.toHaveBeenCalled();
});

it('fills in the address and reported time zone from a fresh city-level fix', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  renderButton();

  expect(
    await screen.findByText(
      'Filled in from your current location. Check the details below.',
    ),
  ).toBeTruthy();
  expect(dismiss).toHaveBeenCalled();
  // `Low`, not `Lowest`: Android's low-power priority can wait a long time.
  expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({
    accuracy: Location.Accuracy.Low,
  });
  expect(onDetected).toHaveBeenCalledWith({
    city: 'Colombo',
    region: 'Western',
    postalCode: '00000',
    countryCode: 'LK',
    timezone: 'Asia/Colombo',
  });
});

it('uses a recent cached position without waiting for a new fix', async () => {
  jest.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(position);
  renderButton();

  await waitFor(() => expect(onDetected).toHaveBeenCalled());
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

it('falls back to the wider area when Android reports no city or time zone', async () => {
  setPlatform('android');
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValue([
    {
      city: null,
      subregion: null,
      isoCountryCode: null,
    } as Location.LocationGeocodedAddress,
    {
      city: null,
      subregion: 'Kandy',
      region: 'Central',
      postalCode: null,
      isoCountryCode: 'lk',
      timezone: null,
    } as Location.LocationGeocodedAddress,
  ]);
  renderButton();

  await waitFor(() =>
    expect(onDetected).toHaveBeenCalledWith({
      city: 'Kandy',
      region: 'Central',
      postalCode: '',
      countryCode: 'LK',
      timezone: '',
    }),
  );
});

it('explains denied access and offers Settings when it cannot ask again', async () => {
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({
    status: 'denied',
    canAskAgain: false,
  } as Location.LocationPermissionResponse);
  renderButton();

  expect(
    await screen.findByText('Location access is off. You can type your address below.'),
  ).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Open location settings'));
  expect(openSettings).toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(onDetected).not.toHaveBeenCalled();
});

it('does not offer Settings while the system can still ask for permission', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({
    status: 'denied',
    canAskAgain: true,
  } as Location.LocationPermissionResponse);
  renderButton();

  expect(
    await screen.findByText('Location access is off. You can type your address below.'),
  ).toBeTruthy();
  expect(screen.queryByLabelText('Open location settings')).toBeNull();
});

it('points iOS parents to Settings when Location Services are off, without a permission prompt', async () => {
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
  renderButton();

  expect(await screen.findByText(/Location Services are off on this phone/)).toBeTruthy();
  expect(screen.getByLabelText('Open location settings')).toBeTruthy();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

it('asks Android to turn location on and continues when the parent agrees', async () => {
  setPlatform('android');
  jest
    .mocked(Location.hasServicesEnabledAsync)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  jest.mocked(Location.enableNetworkProviderAsync).mockResolvedValue();
  renderButton();

  await waitFor(() => expect(onDetected).toHaveBeenCalled());
  expect(Location.enableNetworkProviderAsync).toHaveBeenCalled();
});

it('opens Android location settings when the parent declines to turn location on', async () => {
  setPlatform('android');
  const sendIntent = jest.spyOn(Linking, 'sendIntent').mockResolvedValue();
  jest.mocked(Location.hasServicesEnabledAsync).mockResolvedValue(false);
  jest
    .mocked(Location.enableNetworkProviderAsync)
    .mockRejectedValue(new Error('declined'));
  renderButton();

  expect(await screen.findByText(/Location is turned off on this phone/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Open location settings'));
  expect(sendIntent).toHaveBeenCalledWith('android.settings.LOCATION_SOURCE_SETTINGS');
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

it('stops waiting for a slow GPS fix and lets the parent type instead', async () => {
  jest.useFakeTimers();
  jest
    .mocked(Location.getCurrentPositionAsync)
    .mockImplementation(() => new Promise(() => undefined));
  renderButton();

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

it('treats an empty address lookup or a missing geocoder as unavailable', async () => {
  jest.mocked(Location.reverseGeocodeAsync).mockResolvedValueOnce([]);
  renderButton();
  expect(
    await screen.findByText(
      'We couldn’t find your location. You can type your address below.',
    ),
  ).toBeTruthy();

  jest
    .mocked(Location.reverseGeocodeAsync)
    .mockRejectedValueOnce(new Error('Geocoder service not available'));
  fireEvent.press(screen.getByLabelText('Use my current location'));
  await waitFor(() => expect(Location.reverseGeocodeAsync).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByText(
      'We couldn’t find your location. You can type your address below.',
    ),
  ).toBeTruthy();
  expect(onDetected).not.toHaveBeenCalled();
});
