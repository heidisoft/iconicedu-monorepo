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
import { ClassroomLessonExtras } from './classroom-lesson-extras';
import { ChangeInClassroom, LessonActions } from './lesson-actions';
import { MyLessonLinkMenu, MyLessonMenu, StaffSessionMenu } from './lesson-menu';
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
 * tutors change their own lessons (`GET /booking/:orgId/my-lessons`) in one place, the
 * classroom's Sessions tab; other pages link there (ADR-041). Staff who manage
 * schedules change every session from any page. Everyone else sees nothing. After a
 * change the page's data is refreshed.
 */
export function MyLessonActionsProvider({
  orgId,
  orgSlug,
  classroomChannelId = null,
  canManageSessions = false,
  timeZone,
  api: injectedApi,
  onChanged,
  children,
}: {
  orgId: string;
  orgSlug: string;
  /** Set on a classroom's own page, by its channel: the one place lessons change. */
  classroomChannelId?: string | null;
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

  const [version, setVersion] = React.useState(0);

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

  const refresh = React.useCallback(
    async (message: string) => {
      toast.success(message);
      setVersion((current) => current + 1);
      await Promise.all([load(), onChanged?.()]);
      router.refresh();
    },
    [load, onChanged, router],
  );

  const render = React.useCallback<LessonActionsRenderer>(
    ({ lessonRef, layout, startAt, onDone }) => {
      const lesson = lessons.get(lessonRef);
      const changed = (message: string) => {
        onDone?.();
        return refresh(message);
      };
      const inClassroom = classroomChannelId !== null;
      // Nothing to open when the academy makes every change to this tutor's lesson (ADR-032).
      const classroomHref =
        lesson?.classroomChannelId && lesson.academyHandles?.length !== 2
          ? `/${orgSlug}/s/${lesson.classroomChannelId}#sessions`
          : null;
      if (layout === 'menu') {
        const { scheduleId, occurrenceKey } = parseLessonRef(lessonRef);
        const day = getLocalDate(startAt ?? occurrenceKey, timeZone ?? browserTimeZone());
        const calendarHref = `/${orgSlug}/class-schedule?view=day&date=${day ?? ''}`;
        if (lesson && !inClassroom && !canManageSessions)
          return (
            <MyLessonLinkMenu
              lesson={lesson}
              classroomHref={classroomHref}
              calendarHref={calendarHref}
            />
          );
        if (lesson && inClassroom)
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
      if (inClassroom)
        return <LessonActions lesson={lesson} ops={api} onChanged={changed} />;
      return classroomHref ? (
        <ChangeInClassroom
          lesson={lesson}
          href={classroomHref}
          layout={layout === 'dialog' ? 'dialog' : 'card'}
        />
      ) : null;
    },
    [api, canManageSessions, classroomChannelId, lessons, orgSlug, refresh, timeZone],
  );

  const loadBooking = React.useCallback(
    async (lessonRef: string) => {
      const { scheduleId, occurrenceKey } = parseLessonRef(lessonRef);
      return (await api.staffSession(scheduleId, occurrenceKey)).booking;
    },
    [api],
  );

  const sessionsTab = React.useMemo(
    () =>
      classroomChannelId
        ? {
            version,
            extras: (
              <ClassroomLessonExtras
                api={api}
                channelId={classroomChannelId}
                version={version}
                onChanged={refresh}
              />
            ),
          }
        : undefined,
    [api, classroomChannelId, refresh, version],
  );

  return (
    <LessonTimeZoneProvider timeZone={timeZone}>
      <LessonActionsProvider
        render={render}
        loadBooking={canManageSessions ? loadBooking : null}
        sessionsTab={sessionsTab}
      >
        {children}
      </LessonActionsProvider>
    </LessonTimeZoneProvider>
  );
}
