'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const STALE_AFTER_MS = 5 * 60 * 1000;

/**
 * Reloads Home's data when someone returns to a tab left in the background, so a page
 * opened this morning still shows the right next session and its Join button.
 */
export function HomeAutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    let hiddenAt: number | null = null;
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt !== null && Date.now() - hiddenAt >= STALE_AFTER_MS) router.refresh();
      hiddenAt = null;
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [router]);
  return null;
}
