'use client';

import * as React from 'react';
import type { LearningSpaceVM } from '@iconicedu/shared-types';

/** How many recent classrooms a list shows. */
export const RECENT_CLASSROOMS_SHOWN = 5;
/** More are kept, since a list may leave out the person's own or archived ones. */
const MAX_SAVED = 20;

const channelId = (space: LearningSpaceVM) => space.channels.primaryChannel.ids.id;

function read(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The last classrooms the person opened in this browser, latest first. Only ids are
 * kept, per workspace and profile; one that is archived or no longer visible drops out.
 */
export function useRecentClassrooms({
  enabled,
  orgId,
  profileId,
  activeChannelId,
  learningSpaces,
}: {
  enabled: boolean;
  orgId: string;
  profileId: string;
  activeChannelId: string | null;
  learningSpaces: LearningSpaceVM[];
}): LearningSpaceVM[] {
  const key = `iconicedu:recent-classrooms:${orgId}:${profileId}`;
  const [ids, setIds] = React.useState<string[]>([]);
  const openedId =
    activeChannelId &&
    learningSpaces.some((space) => channelId(space) === activeChannelId)
      ? activeChannelId
      : null;

  React.useEffect(() => {
    if (!enabled) return;
    const saved = read(key);
    if (!openedId) {
      setIds(saved);
      return;
    }
    const next = [openedId, ...saved.filter((id) => id !== openedId)].slice(0, MAX_SAVED);
    setIds(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage can be blocked or full; the list then lasts until the page reloads.
    }
  }, [enabled, key, openedId]);

  return React.useMemo(() => {
    if (!enabled) return [];
    const byId = new Map(learningSpaces.map((space) => [channelId(space), space]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }, [enabled, ids, learningSpaces]);
}
