'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CalendarCog,
  CalendarDays,
  MoreHorizontal,
  XCircle,
} from 'lucide-react';
import {
  LESSON_CHANGE_COPY,
  type MyLessonVM,
  type StaffSessionVM,
} from '@iconicedu/shared-types';
import {
  Button,
  CancelSessionDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EditSessionDialog,
  toast,
} from '@iconicedu/ui-web';
import type { LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import {
  cancelStaffSession,
  editStaffSession,
} from '@iconicedu/web/lib/lessons/staff-session-changes';
import { LessonChangeDialog, type LessonChangeMode } from './lesson-change-dialog';

type Changed = (message: string) => void | Promise<void>;

const ICON = 'size-4';

/** The ⋯ button and its items: the changes first, then links. */
function MenuShell({
  label,
  onOpen,
  changes,
  calendarHref,
  editScheduleHref,
}: {
  label: string;
  onOpen?: () => void;
  changes: React.ReactNode;
  calendarHref: string;
  /** Undefined while it is being read; null when there is none to offer. */
  editScheduleHref?: string | null;
}) {
  return (
    <DropdownMenu onOpenChange={(open) => open && onOpen?.()}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          className="shrink-0"
          aria-label={`More for ${label}`}
        >
          <MoreHorizontal aria-hidden className={ICON} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {changes}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={calendarHref}>
            <CalendarDays className={ICON} />
            Open in calendar
          </Link>
        </DropdownMenuItem>
        {editScheduleHref ? (
          <DropdownMenuItem asChild>
            <Link href={editScheduleHref}>
              <CalendarCog className={ICON} />
              Edit full schedule
            </Link>
          </DropdownMenuItem>
        ) : editScheduleHref === undefined ? (
          <DropdownMenuItem disabled>
            <CalendarCog className={ICON} />
            Edit full schedule
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Outside the classroom, for the lesson's own family or tutor: a link to its changes. */
export function MyLessonLinkMenu({
  lesson,
  classroomHref,
  calendarHref,
}: {
  lesson: MyLessonVM;
  /** Null when the academy makes this tutor's changes, or it has no conversation. */
  classroomHref: string | null;
  calendarHref: string;
}) {
  return (
    <MenuShell
      label={lesson.classroomTitle ?? 'this lesson'}
      calendarHref={calendarHref}
      editScheduleHref={null}
      changes={
        classroomHref ? (
          <DropdownMenuItem asChild>
            <Link href={classroomHref}>
              <CalendarClock className={ICON} />
              {LESSON_CHANGE_COPY.changeInClassroom}
            </Link>
          </DropdownMenuItem>
        ) : (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {LESSON_CHANGE_COPY.academyHandles(false, false)}
          </p>
        )
      }
    />
  );
}

/** For the lesson's own family or tutor, in its classroom. */
export function MyLessonMenu({
  lesson,
  ops,
  calendarHref,
  editScheduleHref,
  onChanged,
}: {
  lesson: MyLessonVM;
  ops: LessonsApi;
  calendarHref: string;
  /** Null unless they may also manage schedules as staff. */
  editScheduleHref: string | null;
  onChanged: Changed;
}) {
  const [mode, setMode] = React.useState<LessonChangeMode | null>(null);
  const tutorMoved = lesson.role === 'family' && !!lesson.freeAfterTutorMove;
  // Changes the academy hasn't turned on for this tutor are left out (ADR-032).
  const showMove = !lesson.academyHandles?.includes('move');
  const showCancel = !lesson.academyHandles?.includes('cancel');
  return (
    <>
      <MenuShell
        label={lesson.classroomTitle ?? 'this lesson'}
        calendarHref={calendarHref}
        editScheduleHref={editScheduleHref}
        changes={
          <>
            {showMove ? (
              <DropdownMenuItem
                disabled={!lesson.canReschedule}
                onSelect={() => setMode('reschedule')}
              >
                <CalendarClock className={ICON} />
                <span className="flex flex-col">
                  {tutorMoved ? 'Pick another time' : 'Reschedule'}
                  {lesson.canReschedule ? null : (
                    <span className="text-xs">{LESSON_CHANGE_COPY.movedOnce}</span>
                  )}
                </span>
              </DropdownMenuItem>
            ) : null}
            {showCancel ? (
              <DropdownMenuItem
                variant="destructive"
                disabled={!lesson.canCancel}
                onSelect={() => setMode('cancel')}
              >
                <XCircle className={ICON} />
                {tutorMoved ? 'Cancel free' : 'Cancel lesson'}
              </DropdownMenuItem>
            ) : null}
            {showMove && showCancel ? null : (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {LESSON_CHANGE_COPY.academyHandles(showMove, showCancel)}
              </p>
            )}
          </>
        }
      />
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

/** For staff who manage schedules, on any session. */
export function StaffSessionMenu({
  orgSlug,
  scheduleId,
  occurrenceKey,
  api,
  calendarHref,
  onChanged,
}: {
  orgSlug: string;
  scheduleId: string;
  occurrenceKey: string;
  api: LessonsApi;
  calendarHref: string;
  onChanged: Changed;
}) {
  const [mode, setMode] = React.useState<'edit' | 'cancel' | null>(null);
  const [session, setSession] = React.useState<StaffSessionVM | null>(null);
  const reading = React.useRef<Promise<StaffSessionVM> | null>(null);
  const target = { orgSlug, scheduleId, occurrenceKey };

  // Read when the menu opens, so its windows are ready, and again after a change.
  const read = () => {
    const request = api.staffSession(scheduleId, occurrenceKey);
    reading.current = request;
    setSession(null);
    request.then(setSession, () => setSession(null));
    return request;
  };
  const explain = (error: unknown, fallback: string) =>
    toast.error(error instanceof Error && error.message ? error.message : fallback);

  const editable = session && {
    ...session,
    id: `${scheduleId}-${occurrenceKey}`,
    originalStartAt: session.occurrenceKey,
  };

  return (
    <>
      <MenuShell
        label={session?.title ?? 'this session'}
        onOpen={() => void read().catch(() => undefined)}
        calendarHref={calendarHref}
        editScheduleHref={
          session
            ? session.classroomId && `/${orgSlug}/admin/classrooms/${session.classroomId}`
            : undefined
        }
        changes={
          <>
            <DropdownMenuItem
              onSelect={() => {
                setMode('edit');
                (reading.current ?? read()).catch((error: unknown) => {
                  setMode(null);
                  explain(error, 'Could not load this session. Try again.');
                });
              }}
            >
              <CalendarClock className={ICON} />
              Reschedule
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => setMode('cancel')}>
              <XCircle className={ICON} />
              Cancel session
            </DropdownMenuItem>
          </>
        }
      />
      <EditSessionDialog
        session={editable}
        open={mode === 'edit'}
        onOpenChange={(open) => !open && setMode(null)}
        loadBooking={async () => (await (reading.current ?? read())).booking}
        onSave={async (input) => {
          try {
            const saved = await editStaffSession(target, input);
            if (saved.confirm) return saved.confirm;
            await onChanged(saved.message);
          } catch (error) {
            explain(error, 'Unable to update this session.');
            throw error;
          }
        }}
      />
      <CancelSessionDialog
        open={mode === 'cancel'}
        session={editable}
        onOpenChange={(open) => !open && setMode(null)}
        loadBooking={async () => (await read()).booking}
        onConfirm={async (input) => {
          try {
            const { message } = await cancelStaffSession(target, input, api.staffCancel);
            await onChanged(message);
          } catch (error) {
            explain(error, 'Unable to cancel this session.');
            throw error;
          }
        }}
      />
    </>
  );
}
