import { useEffect, useState } from 'react';
import { InteractionManager } from 'react-native';

/** Defers noncritical work until the initial native navigation/render work settles. */
export function useAfterInteractions(): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => setReady(true));
    return () => task.cancel();
  }, []);

  return ready;
}
