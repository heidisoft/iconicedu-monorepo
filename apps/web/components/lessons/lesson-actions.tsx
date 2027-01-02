'use client';

import * as React from 'react';
import Link from 'next/link';
import { CalendarClock, XCircle } from 'lucide-react';
import { LESSON_CHANGE_COPY, type MyLessonVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import {
  LessonChangeDialog,
  type LessonChangeMode,
  type LessonChangeOps,
} from './lesson-change-dialog';

/** What a tutor's move means to the family, with what they can do about it below. */
function TutorMovedNote({ canReschedule }: { canReschedule: boolean }) {
  return (
    <p className="w-full rounded-xl bg-info/10 px-3 py-2 text-xs text-foreground">
      {LESSON_CHANGE_COPY.familyTutorMoved(canReschedule)}
    </p>
  );
}

/**
 * Outside the classroom, where a lesson's changes are: its Sessions tab (ADR-041).
 * `dialog` sits in a lesson's details, `card` under a session's text.
 */
export function ChangeInClassroom({
  lesson,
  href,
  layout,
}: {
  lesson: MyLessonVM;
  href: string;
  layout: 'dialog' | 'card';
}) {
  const tutorMoved = lesson.role === 'family' && !!lesson.freeAfterTutorMove;
  return (
    <div className="flex flex-col items-start gap-2">
      {tutorMoved ? <TutorMovedNote canReschedule={lesson.canReschedule} /> : null}
      <Button
        asChild
        size="sm"
        variant="outline"
        className={cn(
          'gap-1.5',
          layout === 'dialog' ? 'w-full' : 'h-7 rounded-full px-3 text-xs',
        )}
      >
        <Link
          href={href}
          aria-label={`Change ${lesson.classroomTitle ?? 'lesson'} in its classroom`}
        >
          <CalendarClock aria-hidden className="size-3.5" />
          {LESSON_CHANGE_COPY.changeInClassroom}
        </Link>
      </Button>
    </div>
  );
}

/**
 * Reschedule and Cancel for one of the signed-in person's lessons, in its classroom.
 */
export function LessonActions({
  lesson,
  ops,
  onChanged,
}: {
  lesson: MyLessonVM;
  ops: LessonChangeOps;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const [mode, setMode] = React.useState<LessonChangeMode | null>(null);
  const label = lesson.classroomTitle ?? 'lesson';
  // The tutor chose this time, not the family: say so, with what they can do.
  const tutorMoved = lesson.role === 'family' && !!lesson.freeAfterTutorMove;
  return (
    <>
      <div
        role="group"
        aria-label={`Change ${label}`}
        className={cn('flex flex-wrap items-center gap-2', tutorMoved && 'w-full')}
      >
        {tutorMoved ? <TutorMovedNote canReschedule={lesson.canReschedule} /> : null}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 rounded-full px-3 text-xs"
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
            className="h-7 gap-1.5 rounded-full px-3 text-xs"
            disabled={!lesson.canCancel}
            onClick={() => setMode('cancel')}
          >
            <XCircle className="size-3.5" />
            {tutorMoved ? 'Cancel free' : 'Cancel'}
          </Button>
        </div>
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
