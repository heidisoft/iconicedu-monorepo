import { useEffect, useSyncExternalStore } from 'react';

/**
 * Full-screen prompts that must never stack. The prompt on screen keeps the
 * slot until it closes; then the highest priority waiting prompt shows next
 * (equal priorities first come, first served). Nothing is ever pulled off
 * screen mid-read.
 */
export const PRESENTATION_PRIORITY = {
  updateRequired: 100,
  tour: 50,
  pushPermission: 40,
  pushNudge: 40,
  whatsNew: 30,
} as const;

type Claim = { priority: number; order: number };

export function createPresentationSlotStore() {
  const claims = new Map<string, Claim>();
  const listeners = new Set<() => void>();
  let order = 0;
  let holder: string | null = null;

  const setHolder = (next: string | null) => {
    if (next === holder) return;
    holder = next;
    listeners.forEach((listener) => listener());
  };

  const pickNext = () => {
    let next: string | null = null;
    let best: Claim | null = null;
    for (const [id, claim] of claims) {
      if (
        !best ||
        claim.priority > best.priority ||
        (claim.priority === best.priority && claim.order < best.order)
      ) {
        best = claim;
        next = id;
      }
    }
    setHolder(next);
  };

  return {
    claim(id: string, priority: number) {
      const existing = claims.get(id);
      if (existing?.priority === priority) return;
      claims.set(id, { priority, order: existing?.order ?? order++ });
      if (holder === null) pickNext();
    },
    release(id: string) {
      if (!claims.delete(id)) return;
      if (holder === id) pickNext();
    },
    holder: () => holder,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const presentationSlots = createPresentationSlotStore();

/**
 * Claims the shared slot while `wants` is true and reports whether this
 * prompt may show right now.
 */
export function usePresentationSlot(
  id: string,
  priority: number,
  wants: boolean,
  store = presentationSlots,
): boolean {
  useEffect(() => {
    if (!wants) return;
    store.claim(id, priority);
    return () => store.release(id);
  }, [id, priority, store, wants]);

  const holder = useSyncExternalStore(store.subscribe, store.holder, store.holder);
  return wants && holder === id;
}
