import React, { createContext, useContext } from 'react';
import { TOUR_ANCHORS } from '@/lib/tour/tour-anchors';
import { useTourAnchor } from './use-tour-anchor';

/**
 * Names the message a tour should spotlight. The classroom screen provides the
 * newest message's id around its message list, and whichever row renders that
 * message (classic or feed theme) registers itself as the tour target.
 * Outside a provider nothing registers, so DMs, threads and other lists are
 * never tour targets.
 */
const TourMessageTargetContext = createContext<string | null>(null);

export function TourMessageTargetProvider({
  messageId,
  children,
}: {
  messageId: string | null;
  children: React.ReactNode;
}) {
  return (
    <TourMessageTargetContext.Provider value={messageId}>
      {children}
    </TourMessageTargetContext.Provider>
  );
}

/** Anchor props for a message row; inert unless it renders the target message. */
export function useTourMessageAnchor(messageIds: string | readonly string[]) {
  const targetId = useContext(TourMessageTargetContext);
  const isTarget =
    targetId !== null &&
    (typeof messageIds === 'string'
      ? messageIds === targetId
      : messageIds.includes(targetId));
  return useTourAnchor(isTarget ? TOUR_ANCHORS.classroomMessage : null);
}
