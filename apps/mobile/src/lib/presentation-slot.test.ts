import { act, renderHook } from '@testing-library/react-native';
import {
  PRESENTATION_PRIORITY,
  createPresentationSlotStore,
  usePresentationSlot,
} from './presentation-slot';

describe('createPresentationSlotStore', () => {
  it('gives the slot to the highest priority claim', () => {
    const store = createPresentationSlotStore();
    store.claim('push', PRESENTATION_PRIORITY.pushPermission);
    expect(store.holder()).toBe('push');
    store.claim('tour', PRESENTATION_PRIORITY.tour);
    expect(store.holder()).toBe('tour');
    store.claim('update', PRESENTATION_PRIORITY.updateRequired);
    expect(store.holder()).toBe('update');
    store.release('update');
    expect(store.holder()).toBe('tour');
    store.release('tour');
    expect(store.holder()).toBe('push');
    store.release('push');
    expect(store.holder()).toBeNull();
  });

  it('serves equal priorities first come, first served', () => {
    const store = createPresentationSlotStore();
    store.claim('a', 10);
    store.claim('b', 10);
    expect(store.holder()).toBe('a');
    store.claim('a', 10);
    expect(store.holder()).toBe('a');
  });

  it('notifies only when the holder changes', () => {
    const store = createPresentationSlotStore();
    const listener = jest.fn();
    store.subscribe(listener);
    store.claim('tour', 50);
    store.claim('whats-new', 30);
    store.release('missing');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('usePresentationSlot', () => {
  it('waits for a higher priority prompt to finish', () => {
    const store = createPresentationSlotStore();
    const update = renderHook(
      ({ wants }) => usePresentationSlot('update', 100, wants, store),
      { initialProps: { wants: true } },
    );
    const tour = renderHook(() => usePresentationSlot('tour', 50, true, store));

    expect(update.result.current).toBe(true);
    expect(tour.result.current).toBe(false);

    act(() => update.rerender({ wants: false }));
    expect(update.result.current).toBe(false);
    expect(tour.result.current).toBe(true);
  });

  it('releases the slot on unmount', () => {
    const store = createPresentationSlotStore();
    const { unmount } = renderHook(() => usePresentationSlot('tour', 50, true, store));
    expect(store.holder()).toBe('tour');
    unmount();
    expect(store.holder()).toBeNull();
  });
});
