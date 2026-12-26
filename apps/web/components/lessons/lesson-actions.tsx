'use client';

import * as React from 'react';
import { CalendarClock, XCircle } from 'lucide-react';
import { LESSON_CHANGE_COPY, type MyLessonVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  LessonChangeDialog,
  type LessonChangeMode,
  type LessonChangeOps,
} from './lesson-change-dialog';

/**
 * Reschedule and Cancel for one lesson the signed-in person may change. `dialog`
 * sits in the calendar's lesson details, `card` in a classroom session or a
 * Billing row.
 */
export function LessonActions({
  lesson,
  ops,
  layout,
  onChanged,
}: {
  lesson: MyLessonVM;
  ops: LessonChangeOps;
  layout: 'dialog' | 'card';
  onChanged: (message: string) => void | Promise<void>;
}) {
  const [mode, setMode] = React.useState<LessonChangeMode | null>(null);
  const label = lesson.classroomTitle ?? 'lesson';
  const dialog = layout === 'dialog';
  // The tutor chose this time, not the family: say so, with what they can do.
  const tutorMoved = lesson.role === 'family' && !!lesson.freeAfterTutorMove;
  return (
    <>
      <div
        role="group"
        aria-label={`Change ${label}`}
        className={cn(
          'flex flex-wrap items-center gap-2',
          dialog && 'flex-col items-stretch',
          tutorMoved && 'w-full',
        )}
      >
        {tutorMoved ? (
          <p className="w-full rounded-xl bg-info/10 px-3 py-2 text-xs text-foreground">
            {LESSON_CHANGE_COPY.familyTutorMoved(lesson.canReschedule)}
          </p>
        ) : dialog ? (
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {lesson.role === 'tutor' ? 'Change this lesson' : 'Can’t make it?'}
          </p>
        ) : null}
        <div className={cn('flex flex-wrap gap-2', dialog && 'grid grid-cols-2')}>
          <Button
            size="sm"
            variant="outline"
            className={cn('gap-1.5', !dialog && 'h-7 rounded-full px-3 text-xs')}
            disabled={!lesson.canReschedule}
            title={lesson.canReschedule ? undefined : LESSON_CHANGE_COPY.movedOnce}
            onClick={() => setMode('reschedule')}
          >
            <CalendarClock className="size-3.5" />
            {tutorMoved ? 'Pick another time' : 'Reschedule'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={cn('gap-1.5', !dialog && 'h-7 rounded-full px-3 text-xs')}
            disabled={!lesson.canCancel}
            onClick={() => setMode('cancel')}
          >
            <XCircle className="size-3.5" />
            {tutorMoved ? 'Cancel free' : 'Cancel'}
          </Button>
        </div>
        {!lesson.canReschedule && dialog ? (
          <p className="text-xs text-muted-foreground">{LESSON_CHANGE_COPY.movedOnce}</p>
        ) : null}
      </div>
      <LessonChangeDialog
        lesson={lesson}
        mode={mode}
        ops={ops}
        onOpenChange={(open) => !open && setMode(null)}
        onChanged={onChanged}
        onMoveInstead={lesson.canReschedule ? () => setMode('reschedule') : undefined}
      />
    </>
  );
}
