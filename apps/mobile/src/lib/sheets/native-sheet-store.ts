import type { ReactNode } from 'react';

/** Caller-owned content for one native route. Nested sheets keep their parent mounted. */
export type NativeSheetEntry = {
  key: number;
  node: ReactNode;
  dismissible: boolean;
  fullScreen?: boolean;
  /** Medium detent first, large on drag (see NATIVE_SHEET_EXPANDABLE_ROUTE). */
  expandable?: boolean;
  onUserDismiss?: () => void;
  onDidDismiss?: () => void;
  onGone?: () => void;
};

type Navigator = { push: (key: number) => void; back: (count?: number) => void };
let entries: NativeSheetEntry[] = [];
let nextKey = 1;
const mounted = new Set<number>();
const closing = new Set<number>();
const navigators = new Map<number, Navigator>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export const nativeSheetStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getEntry(key?: number): NativeSheetEntry | null {
    return (
      (key === undefined ? entries.at(-1) : entries.find((item) => item.key === key)) ??
      null
    );
  },
  open(next: Omit<NativeSheetEntry, 'key'>, nav: Navigator): number {
    const key = nextKey++;
    entries = [...entries, { ...next, key }];
    navigators.set(key, nav);
    nav.push(key);
    emit();
    return key;
  },
  update(key: number, patch: Partial<Omit<NativeSheetEntry, 'key'>>) {
    if (!entries.some((item) => item.key === key)) return;
    entries = entries.map((item) => (item.key === key ? { ...item, ...patch } : item));
    emit();
  },
  close(key: number) {
    const index = entries.findIndex((item) => item.key === key);
    if (index < 0 || closing.has(key)) return;
    // Closing a parent also closes its child routes; never leave an orphan picker.
    for (const item of entries.slice(index)) closing.add(item.key);
    if (mounted.has(key)) navigators.get(key)?.back(entries.length - index);
  },
  routeDidMount(key = entries.at(-1)?.key): boolean {
    if (key === undefined || !entries.some((item) => item.key === key)) return false;
    mounted.add(key);
    return !closing.has(key);
  },
  routeDidUnmount(key = entries.at(-1)?.key) {
    const gone = entries.find((item) => item.key === key);
    if (!gone) return;
    const byCaller = closing.has(gone.key);
    entries = entries.filter((item) => item.key !== gone.key);
    mounted.delete(gone.key);
    closing.delete(gone.key);
    navigators.delete(gone.key);
    emit();
    gone.onGone?.();
    if (!byCaller) gone.onUserDismiss?.();
    gone.onDidDismiss?.();
  },
  reset() {
    entries = [];
    mounted.clear();
    closing.clear();
    navigators.clear();
    emit();
  },
};
