'use client';

import { createContext, useContext, type ReactNode } from 'react';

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
  layout: 'dialog' | 'card';
  /** Called after a change, e.g. to close the dialog the actions sit in. */
  onDone?: () => void;
}

export type LessonActionsRenderer = (input: LessonActionsSlotInput) => ReactNode;

const LessonActionsContext = createContext<LessonActionsRenderer | null>(null);

export function LessonActionsProvider({
  render,
  children,
}: {
  render: LessonActionsRenderer;
  children: ReactNode;
}) {
  return (
    <LessonActionsContext.Provider value={render}>
      {children}
    </LessonActionsContext.Provider>
  );
}

export function LessonActionsSlot({
  lessonRef,
  layout,
  onDone,
}: Omit<LessonActionsSlotInput, 'lessonRef'> & { lessonRef: string | null }) {
  const render = useContext(LessonActionsContext);
  if (!render || !lessonRef) return null;
  return <>{render({ lessonRef, layout, onDone })}</>;
}

export { lessonRefFor, lessonRefOf } from '@iconicedu/ui-web/lib/lesson-ref';
