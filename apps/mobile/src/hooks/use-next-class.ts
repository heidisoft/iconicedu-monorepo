import { useEffect, useMemo, useState } from 'react';
import type { ClassScheduleVM } from '@iconicedu/shared-types';
import { findNextClassInSchedules, formatNextClassTime } from '@/lib/messages/next-class';

const TICK_MS = 60_000;

/**
 * The live or next class for a classroom header, re-evaluated every minute so
 * it flips to "Live now" and on to the following class without a reload.
 */
export function useNextClass(schedules: readonly ClassScheduleVM[] | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  const hasSchedules = Boolean(schedules?.length);

  useEffect(() => {
    if (!hasSchedules) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [hasSchedules]);

  return useMemo(() => {
    const next = findNextClassInSchedules(schedules ?? [], now);
    if (!next) return null;
    return { label: formatNextClassTime(next.startAt, now), isLive: next.isLive };
  }, [schedules, now]);
}
