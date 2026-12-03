import type { TourAnchorId } from './tour-anchors';

export const TOUR_ROLES = ['guardian', 'child', 'educator', 'staff'] as const;
export type TourRole = (typeof TOUR_ROLES)[number];

export const TOUR_KINDS = [
  'home',
  'messages',
  'notifications',
  'account',
  'classroom',
] as const;
export type TourKind = (typeof TOUR_KINDS)[number];

export type TourId = `${TourKind}.${TourRole}`;

/**
 * One card in a tour. Steps with an `anchor` spotlight the element registered
 * with `useTourAnchor(anchor)`; a list means "the first of these that is on
 * screen", for controls that only exist some of the time. A step whose anchor
 * never appears (missing data, feature flag off, role-specific UI) is skipped
 * automatically. Steps without an anchor show a centred card.
 */
export type TourStep = {
  id: string;
  anchor?: TourAnchorId | readonly TourAnchorId[];
  title: string;
  body: string;
};

export type TourDefinition = {
  id: TourId;
  /** Bump to show a changed tour again to people who already saw it. */
  version: number;
  steps: TourStep[];
};

export type TourOutcome = 'completed' | 'skipped';
