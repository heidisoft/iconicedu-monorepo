import { useEffect, useMemo, useState } from 'react';
import type { ClassScheduleVM } from '@iconicedu/shared-types';
import { findNextClassInSchedules, formatNextClassTime } from '@/lib/messages/next-class';
import { getSessionJoinState, SESSION_JOIN_WINDOW_MS } from './use-session-join-state';

const TICK_MS = 60_000;

/**
 * The live or next class for a classroom header, re-evaluated every minute so
 * it flips to "Live now" and on to the following class without a reload.
 */
export function useNextClass(schedules: readonly ClassScheduleVM[] | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  const hasSchedules = Boolean(schedules?.length);
  const next = useMemo(
    () => findNextClassInSchedules(schedules ?? [], now),
    [schedules, now],
  );
  const start = next ? Date.parse(next.startAt) : Infinity;
  const end = next ? Date.parse(next.endAt) : Infinity;

  useEffect(() => {
    if (!hasSchedules) return;
    setNow(Date.now());
  }, [hasSchedules]);

  useEffect(() => {
    if (!hasSchedules) return;
    const boundary = Math.min(
      ...[start - SESSION_JOIN_WINDOW_MS, start, end].filter((time) => time > now),
    );
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Math.min(TICK_MS, boundary - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [hasSchedules, start, end, now]);

  if (!next) return null;
  return {
    label: formatNextClassTime(next.startAt, now),
    isLive: next.isLive,
    meetingLink: next.meetingLink,
    joinState: getSessionJoinState(next.startAt, next.endAt, now),
  };
}
