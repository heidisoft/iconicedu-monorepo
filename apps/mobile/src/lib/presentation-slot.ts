import { useEffect, useSyncExternalStore } from 'react';

/**
 * Full-screen prompts that must never stack. The highest priority claim is
 * shown; equal priorities are served first come, first served. A lower
 * priority prompt keeps its claim and appears once the slot frees up.
 */
export const PRESENTATION_PRIORITY = {
  updateRequired: 100,
  tour: 50,
  pushPermission: 40,
  whatsNew: 30,
} as const;

type Claim = { priority: number; order: number };

export function createPresentationSlotStore() {
  const claims = new Map<string, Claim>();
  const listeners = new Set<() => void>();
  let order = 0;
  let holder: string | null = null;

  const recompute = () => {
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
    if (next !== holder) {
      holder = next;
      listeners.forEach((listener) => listener());
    }
  };

  return {
    claim(id: string, priority: number) {
      const existing = claims.get(id);
      if (existing?.priority === priority) return;
      claims.set(id, { priority, order: existing?.order ?? order++ });
      recompute();
    },
    release(id: string) {
      if (!claims.delete(id)) return;
      recompute();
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
