import { TOUR_ROLES, type TourId, type TourKind, type TourRole } from './tour-types';

/**
 * Maps a profile kind to the tour audience. A parent using "View as" their
 * child gets no tour: the child gets their own on their own login, and the
 * parent's tour would describe the wrong screens.
 */
export function resolveTourRole(
  profileKind: string | null | undefined,
  options: { isViewingAsChild?: boolean } = {},
): TourRole | null {
  if (options.isViewingAsChild) return null;
  return (TOUR_ROLES as readonly string[]).includes(profileKind ?? '')
    ? (profileKind as TourRole)
    : null;
}

export function tourIdFor(kind: TourKind, role: TourRole): TourId {
  return `${kind}.${role}`;
}
