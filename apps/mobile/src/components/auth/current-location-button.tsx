import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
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

const UNAVAILABLE = 'We couldn’t find your location. You can type your address below.';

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
 * Optional address auto-fill for the onboarding Location step. Only asks for
 * location permission when the parent taps it, and always ends in a clear state
 * within `LOCATION_LOOKUP_TIMEOUT_MS`.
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
  const [canOpenSettings, setCanOpenSettings] = useState(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  async function detect() {
    setBusy(true);
    setMessage(null);
    setCanOpenSettings(false);
    try {
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (!mounted.current) return;
      if (status !== 'granted') {
        setCanOpenSettings(canAskAgain === false);
        setMessage('Location access is off. You can type your address below.');
        return;
      }
      const position = await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Lowest }),
        LOCATION_LOOKUP_TIMEOUT_MS,
      );
      const [address] = await withTimeout(
        Location.reverseGeocodeAsync(position.coords),
        LOCATION_LOOKUP_TIMEOUT_MS,
      );
      if (!mounted.current) return;
      if (!address || (!address.city && !address.isoCountryCode)) {
        setMessage(UNAVAILABLE);
        return;
      }
      onDetected({
        city: address.city ?? '',
        region: address.region ?? '',
        postalCode: address.postalCode ?? '',
        countryCode: address.isoCountryCode ?? '',
        timezone: address.timezone ?? '',
      });
      setMessage('Filled in from your current location. Check the details below.');
    } catch {
      if (mounted.current) setMessage(UNAVAILABLE);
    } finally {
      if (mounted.current) setBusy(false);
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
      {canOpenSettings && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open location settings"
          onPress={() => void Linking.openSettings()}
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
  label: { fontSize: 16, fontWeight: '600' },
  message: { fontSize: 14, lineHeight: 20 },
  settings: { alignSelf: 'flex-start', paddingVertical: 4 },
});
