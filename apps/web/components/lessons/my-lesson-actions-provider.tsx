'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { MyLessonVM } from '@iconicedu/shared-types';
import { LessonActionsProvider, lessonRefFor, toast } from '@iconicedu/ui-web';
import type { LessonActionsRenderer } from '@iconicedu/ui-web';
import { getLocalDate } from '@iconicedu/utils';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { lessonsApi, type LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { LessonActions } from './lesson-actions';
import { MyLessonMenu, StaffSessionMenu } from './lesson-menu';
import { LessonTimeZoneProvider } from './lesson-timezone';

const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The schedule and original start that `lessonRefFor` put together. */
function parseLessonRef(lessonRef: string) {
  const [scheduleId = '', epochMs] = lessonRef.split('|');
  return { scheduleId, occurrenceKey: new Date(Number(epochMs)).toISOString() };
}

/**
 * Puts the changes the signed-in person may make on a lesson wherever ui-web shows
 * one: the ⋯ menu on session tiles and buttons in lesson details. Families and
 * tutors get them on their own lessons (`GET /booking/:orgId/my-lessons`); staff who
 * manage schedules get them on every session. Everyone else sees none. After a
 * change the page's data is refreshed.
 */
export function MyLessonActionsProvider({
  orgId,
  orgSlug,
  canManageSessions = false,
  timeZone,
  api: injectedApi,
  onChanged,
  children,
}: {
  orgId: string;
  orgSlug: string;
  /** Staff with `classrooms.schedule`; the API checks it again. */
  canManageSessions?: boolean;
  /** The viewer's display timezone, as the page shows lesson times. */
  timeZone?: string | null;
  /** Replaceable in tests. */
  api?: LessonsApi;
  /** Lets the page reload what it shows; the server data is refreshed either way. */
  onChanged?: () => void | Promise<void>;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const api = React.useMemo(
    () =>
      injectedApi ?? lessonsApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [injectedApi, orgId],
  );
  const [lessons, setLessons] = React.useState<Map<string, MyLessonVM>>(new Map());

  const load = React.useCallback(async () => {
    try {
      const { lessons: mine } = await api.myLessons();
      const next = new Map<string, MyLessonVM>();
      for (const lesson of mine) {
        const ref = lessonRefFor(lesson.scheduleId, lesson.occurrenceKey);
        if (ref) next.set(ref, lesson);
      }
      setLessons(next);
    } catch {
      // No changeable lessons (or not signed in as a family or tutor): no actions.
      setLessons(new Map());
    }
  }, [api]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const render = React.useCallback<LessonActionsRenderer>(
    ({ lessonRef, layout, startAt, onDone }) => {
      const lesson = lessons.get(lessonRef);
      const changed = async (message: string) => {
        toast.success(message);
        onDone?.();
        await Promise.all([load(), onChanged?.()]);
        router.refresh();
      };
      if (layout === 'menu') {
        const { scheduleId, occurrenceKey } = parseLessonRef(lessonRef);
        const day = getLocalDate(startAt ?? occurrenceKey, timeZone ?? browserTimeZone());
        const calendarHref = `/${orgSlug}/class-schedule?view=day&date=${day ?? ''}`;
        if (lesson)
          return (
            <MyLessonMenu
              lesson={lesson}
              ops={api}
              calendarHref={calendarHref}
              editScheduleHref={
                canManageSessions
                  ? `/${orgSlug}/admin/classrooms/${lesson.classroomId}`
                  : null
              }
              onChanged={changed}
            />
          );
        return canManageSessions ? (
          <StaffSessionMenu
            orgSlug={orgSlug}
            scheduleId={scheduleId}
            occurrenceKey={occurrenceKey}
            api={api}
            calendarHref={calendarHref}
            onChanged={changed}
          />
        ) : null;
      }
      if (!lesson) return null;
      // On a tile the changes are in its menu; only a tutor's move needs an answer.
      if (layout === 'notice' && !(lesson.role === 'family' && lesson.freeAfterTutorMove))
        return null;
      return (
        <LessonActions
          lesson={lesson}
          ops={api}
          layout={layout === 'dialog' ? 'dialog' : 'card'}
          onChanged={changed}
        />
      );
    },
    [api, canManageSessions, lessons, load, onChanged, orgSlug, router, timeZone],
  );

  const loadBooking = React.useCallback(
    async (lessonRef: string) => {
      const { scheduleId, occurrenceKey } = parseLessonRef(lessonRef);
      return (await api.staffSession(scheduleId, occurrenceKey)).booking;
    },
    [api],
  );

  return (
    <LessonTimeZoneProvider timeZone={timeZone}>
      <LessonActionsProvider
        render={render}
        loadBooking={canManageSessions ? loadBooking : null}
      >
        {children}
      </LessonActionsProvider>
    </LessonTimeZoneProvider>
  );
}
