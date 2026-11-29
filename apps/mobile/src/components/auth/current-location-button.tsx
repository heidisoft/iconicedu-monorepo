import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MapPin } from 'lucide-react-native';
import * as Location from 'expo-location';
import type { AppColors } from '@/lib/theme';

export type DetectedAddress = {
  city: string;
  region: string;
  postalCode: string;
  countryCode: string;
  /** Reported by the geocoder on iOS; empty when unknown (Android). */
  timezone: string;
};

/** Give up on a GPS fix after this long rather than leaving a spinner running. */
export const LOCATION_LOOKUP_TIMEOUT_MS = 8_000;
/** A recent cached fix is accurate enough for a city and avoids waiting for GPS. */
const LAST_KNOWN_MAX_AGE_MS = 15 * 60_000;
const LAST_KNOWN_MAX_ERROR_M = 5_000;

const UNAVAILABLE = 'We couldn’t find your location. You can type your address below.';
const PERMISSION_OFF = 'Location access is off. You can type your address below.';
const servicesOffMessage = () =>
  Platform.OS === 'ios'
    ? 'Location Services are off on this phone. Turn them on in Settings → Privacy & Security, or type your address below.'
    : 'Location is turned off on this phone. Turn it on, or type your address below.';
const FILLED = 'Filled in from your current location. Check the details below.';

type SettingsTarget = 'app' | 'device-location' | null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Location timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Makes sure device location is on. Android can show the system "turn on
 * location" dialog; iOS cannot, so the parent is pointed to Settings.
 */
async function ensureLocationServices(): Promise<boolean> {
  if (await Location.hasServicesEnabledAsync()) return true;
  if (Platform.OS !== 'android') return false;
  try {
    await Location.enableNetworkProviderAsync();
  } catch {
    return false; // The parent declined the system dialog.
  }
  return Location.hasServicesEnabledAsync();
}

/** A recent cached fix when there is one (instant), otherwise a fresh city-level fix. */
async function currentPosition(): Promise<Location.LocationObject> {
  const lastKnown = await Location.getLastKnownPositionAsync({
    maxAge: LAST_KNOWN_MAX_AGE_MS,
    requiredAccuracy: LAST_KNOWN_MAX_ERROR_M,
  }).catch(() => null);
  if (lastKnown) return lastKnown;
  // `Low` is roughly 1 km: fast on iOS and the balanced (Wi-Fi/cell) provider
  // on Android. `Lowest` maps to Android's low-power priority, which can wait
  // a long time for a fix when no other app is requesting location.
  return withTimeout(
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }),
    LOCATION_LOOKUP_TIMEOUT_MS,
  );
}

/** Android often leaves `city` empty for smaller places; fall back to the wider area. */
function toDetectedAddress(
  results: Location.LocationGeocodedAddress[],
): DetectedAddress | null {
  const address = results.find((result) => result.isoCountryCode) ?? results[0];
  if (!address) return null;
  const city = address.city ?? address.subregion ?? '';
  const countryCode = address.isoCountryCode?.toUpperCase() ?? '';
  if (!city && !countryCode) return null;
  return {
    city,
    region: address.region ?? '',
    postalCode: address.postalCode ?? '',
    countryCode,
    timezone: address.timezone ?? '',
  };
}

/**
 * Optional address auto-fill for the onboarding Location step. Only asks for
 * location permission when the parent taps it, and always ends in a clear state
 * within `LOCATION_LOOKUP_TIMEOUT_MS` per lookup.
 */
export function CurrentLocationButton({
  onDetected,
  colors,
}: {
  onDetected: (address: DetectedAddress) => void;
  colors: AppColors;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget>(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  async function detect() {
    Keyboard.dismiss();
    setBusy(true);
    setMessage(null);
    setSettingsTarget(null);
    try {
      // iOS shows its own alert, then reports "denied", if Location Services
      // are off, so check the device switch before asking for permission.
      if (Platform.OS === 'ios' && !(await Location.hasServicesEnabledAsync())) {
        if (!mounted.current) return;
        setSettingsTarget('app');
        setMessage(servicesOffMessage());
        return;
      }
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (!mounted.current) return;
      if (status !== 'granted') {
        setSettingsTarget(canAskAgain === false ? 'app' : null);
        setMessage(PERMISSION_OFF);
        return;
      }
      if (!(await ensureLocationServices())) {
        if (!mounted.current) return;
        setSettingsTarget(Platform.OS === 'android' ? 'device-location' : 'app');
        setMessage(servicesOffMessage());
        return;
      }
      const position = await currentPosition();
      const results = await withTimeout(
        Location.reverseGeocodeAsync({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }),
        LOCATION_LOOKUP_TIMEOUT_MS,
      );
      if (!mounted.current) return;
      const detected = toDetectedAddress(results);
      if (!detected) {
        setMessage(UNAVAILABLE);
        return;
      }
      onDetected(detected);
      setMessage(FILLED);
    } catch {
      // Includes Android devices without a geocoder (no Google Play services).
      if (mounted.current) setMessage(UNAVAILABLE);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function openSettings() {
    if (settingsTarget === 'device-location') {
      void Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(() =>
        Linking.openSettings(),
      );
    } else {
      void Linking.openSettings();
    }
  }

  return (
    <View style={styles.container}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Use my current location"
        accessibilityState={{ disabled: busy, busy }}
        disabled={busy}
        onPress={() => void detect()}
        style={[styles.button, { backgroundColor: colors.actionSubtle }]}
      >
        {busy ? (
          <ActivityIndicator
            accessibilityLabel="Finding your location"
            color={colors.action}
          />
        ) : (
          <>
            <MapPin size={20} color={colors.action} />
            <Text style={[styles.label, { color: colors.action }]}>
              Use my current location
            </Text>
          </>
        )}
      </Pressable>
      {message ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.message, { color: colors.textMuted }]}
        >
          {message}
        </Text>
      ) : null}
      {settingsTarget && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open location settings"
          onPress={openSettings}
          hitSlop={8}
          style={styles.settings}
        >
          <Text style={[styles.label, { color: colors.action }]}>
            Open location settings
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 8, marginBottom: 16 },
  button: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    padding: 14,
    minHeight: 52,
  },
  label: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  message: { fontSize: 14, lineHeight: 20 },
  settings: { alignSelf: 'flex-start', paddingVertical: 4 },
});
