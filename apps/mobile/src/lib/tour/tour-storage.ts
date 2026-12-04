import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TourId, TourOutcome } from './tour-types';

export type TourScope = { orgId: string; profileId: string };

/**
 * Device-local, per organization and profile, so a parent and a child sharing
 * a phone each see their own tour. The version lets a rewritten tour show again.
 */
export function tourStorageKey(
  scope: TourScope,
  tourId: TourId,
  version: number,
): string {
  return `tour:${tourId}:v${version}:${scope.orgId}:${scope.profileId}`;
}

export async function readTourOutcome(
  scope: TourScope,
  tourId: TourId,
  version: number,
): Promise<TourOutcome | null> {
  const value = await AsyncStorage.getItem(tourStorageKey(scope, tourId, version));
  return value === 'completed' || value === 'skipped' ? value : null;
}

export async function writeTourOutcome(
  scope: TourScope,
  tourId: TourId,
  version: number,
  outcome: TourOutcome,
): Promise<void> {
  await AsyncStorage.setItem(tourStorageKey(scope, tourId, version), outcome);
}
