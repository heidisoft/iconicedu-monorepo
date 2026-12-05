import { useEffect, useState } from 'react';

const MINUTE = 60_000;
export const SESSION_JOIN_WINDOW_MS = 10 * MINUTE;

export function getSessionJoinState(
  startAt: string,
  endAt: string | undefined,
  now: number,
) {
  const remaining = Date.parse(startAt) - now;
  if (!Number.isFinite(remaining))
    return { label: 'Unavailable', disabled: true, live: false };
  if (endAt && now >= Date.parse(endAt)) {
    return { label: 'Class ended', disabled: true, live: false };
  }
  if (remaining > SESSION_JOIN_WINDOW_MS) {
    const minutes = Math.ceil(remaining / MINUTE);
    const hours = Math.floor(minutes / 60);
    const time =
      minutes < 60
        ? `${minutes}m`
        : hours < 24
          ? `${hours}h`
          : `${Math.floor(hours / 24)}d`;
    return { label: `Starts in ${time}`, disabled: true, live: false };
  }
  // The button names the action; "Live now" is a status shown beside it.
  const live = remaining <= 0;
  return { label: live ? 'Join now' : 'Join', disabled: false, live };
}

export type SessionJoinState = ReturnType<typeof getSessionJoinState>;

export function useSessionClock(active: boolean, boundaries: number[] = []) {
  const [now, setNow] = useState(Date.now);
  const nextBoundary = Math.min(...boundaries.filter((time) => time > now));
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Math.min(MINUTE, nextBoundary - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [active, nextBoundary, now]);
  return now;
}

export function useSessionJoinState(startAt: string, endAt?: string) {
  const start = Date.parse(startAt);
  const end = endAt ? Date.parse(endAt) : Infinity;
  const now = useSessionClock(Date.now() < end, [
    start - SESSION_JOIN_WINDOW_MS,
    start,
    end,
  ]);
  return getSessionJoinState(startAt, endAt, now);
}
