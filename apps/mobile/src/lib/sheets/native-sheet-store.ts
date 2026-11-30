import type { ReactNode } from 'react';

/**
 * One native form sheet at a time. A caller-side <NativeSheet> streams its
 * children here on every render; the `/sheet` route (presented as an iOS /
 * Android system sheet) renders whatever is current. State and callbacks stay
 * with the caller, so the sheet content is always up to date.
 */
export type NativeSheetEntry = {
  key: number;
  node: ReactNode;
  /** False while the sheet must not be swiped away (e.g. recording audio). */
  dismissible: boolean;
  /** The person dismissed it (swipe, back button); the caller didn't. */
  onUserDismiss?: () => void;
  /** The sheet has fully gone (any reason); safe to present something else. */
  onDidDismiss?: () => void;
  /** Lets the owning <NativeSheet> forget its key. */
  onGone?: () => void;
};

type Navigator = { push: () => void; back: () => void };

let entry: NativeSheetEntry | null = null;
let routeMounted = false;
let closingByCaller = false;
let pendingClose = false;
let nextKey = 1;
let navigator: Navigator | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export const nativeSheetStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getEntry(): NativeSheetEntry | null {
    return entry;
  },

  /** Present a sheet; replaces any other sheet's content rather than stacking. */
  open(next: Omit<NativeSheetEntry, 'key'>, nav: Navigator): number {
    const key = nextKey++;
    const previous = entry;
    entry = { ...next, key };
    closingByCaller = false;
    pendingClose = false;
    navigator = nav;
    if (previous) {
      // Another caller's sheet is being replaced in place: it is gone for them.
      previous.onGone?.();
      previous.onDidDismiss?.();
    }
    if (!routeMounted) nav.push();
    emit();
    return key;
  },

  update(key: number, patch: Partial<Omit<NativeSheetEntry, 'key'>>) {
    if (!entry || entry.key !== key) return;
    entry = { ...entry, ...patch };
    emit();
  },

  /** The caller closed it: dismiss the route without reporting a user dismissal. */
  close(key: number) {
    if (!entry || entry.key !== key) return;
    closingByCaller = true;
    if (routeMounted) navigator?.back();
    else pendingClose = true;
  },

  /**
   * Called by the `/sheet` route. Returns false when there is nothing to show
   * (or the caller already closed it); the route then dismisses itself.
   */
  routeDidMount(): boolean {
    routeMounted = true;
    if (!entry || pendingClose) {
      pendingClose = false;
      if (entry) closingByCaller = true;
      return false;
    }
    return true;
  },

  routeDidUnmount() {
    routeMounted = false;
    const gone = entry;
    const byCaller = closingByCaller;
    entry = null;
    closingByCaller = false;
    pendingClose = false;
    emit();
    if (!gone) return;
    gone.onGone?.();
    if (!byCaller) gone.onUserDismiss?.();
    gone.onDidDismiss?.();
  },

  /** Test helper. */
  reset() {
    entry = null;
    routeMounted = false;
    closingByCaller = false;
    pendingClose = false;
    navigator = null;
    emit();
  },
};
