import { useEffect, useState } from 'react';

/**
 * True only once `active` has stayed true for `delayMs`, so quick loads never
 * flash a loading state. Turns false as soon as `active` does.
 */
export function useDelayedFlag(active: boolean, delayMs = 300) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, delayMs]);
  return shown;
}
