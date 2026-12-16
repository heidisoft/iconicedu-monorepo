'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { StaffSessionBookingVM } from '@iconicedu/shared-types';

/**
 * Where a lesson can be changed (calendar event dialog, classroom Sessions tab),
 * the app supplies the actions: who may change which lesson is the app's to know,
 * so ui-web only marks the place and the lesson.
 *
 * `lessonRef` is `${scheduleId}|${epochMs of the lesson's original start}`: it
 * names one lesson of a weekly schedule even after the lesson was moved.
 */
export interface LessonActionsSlotInput {
  lessonRef: string;
  /**
   * `dialog`: buttons in a lesson's details. `menu`: the ⋯ menu on a session tile.
   * `notice`: under a tile's text, for something the person should act on.
   */
  layout: 'dialog' | 'menu' | 'notice';
  /** When the session starts now, for a link to its day on the calendar. */
  startAt?: string | null;
  /** Called after a change, e.g. to close the dialog the actions sit in. */
  onDone?: () => void;
}

export type LessonActionsRenderer = (input: LessonActionsSlotInput) => ReactNode;

/** Reads a session's booking for staff cancelling it; null when it isn't a booked lesson. */
export type SessionBookingLoader = (
  lessonRef: string,
) => Promise<StaffSessionBookingVM | null>;

const LessonActionsContext = createContext<LessonActionsRenderer | null>(null);
const SessionBookingContext = createContext<SessionBookingLoader | null>(null);

export const useSessionBookingLoader = () => useContext(SessionBookingContext);

export function LessonActionsProvider({
  render,
  loadBooking = null,
  children,
}: {
  render: LessonActionsRenderer;
  /** Only where the viewer may cancel sessions as staff. */
  loadBooking?: SessionBookingLoader | null;
  children: ReactNode;
}) {
  return (
    <LessonActionsContext.Provider value={render}>
      <SessionBookingContext.Provider value={loadBooking}>
        {children}
      </SessionBookingContext.Provider>
    </LessonActionsContext.Provider>
  );
}

export function LessonActionsSlot({
  lessonRef,
  layout,
  startAt,
  onDone,
}: Omit<LessonActionsSlotInput, 'lessonRef'> & { lessonRef: string | null }) {
  const render = useContext(LessonActionsContext);
  if (!render || !lessonRef) return null;
  return <>{render({ lessonRef, layout, startAt, onDone })}</>;
}

export { lessonRefFor, lessonRefOf } from '@iconicedu/ui-web/lib/lesson-ref';
