'use client';
import { createContext, useContext } from 'react';
import type { LiveSessionJoinLinkVM } from '@iconicedu/shared-types';
export const LiveSessionJoinContext = createContext<{
  /** Null when the join was refused and the app already told the user why. */
  joinChannel: (channelId: string) => Promise<LiveSessionJoinLinkVM | null>;
  resolveLink: (href: string) => Promise<LiveSessionJoinLinkVM | null>;
} | null>(null);
export const useLiveSessionJoinContext = () => useContext(LiveSessionJoinContext);
