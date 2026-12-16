'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import type { MyLessonVM } from '@iconicedu/shared-types';
import { LessonActionsProvider, lessonRefFor, toast } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { lessonsApi, type LessonsApi } from '@iconicedu/web/lib/lessons/lessons.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { LessonActions } from './lesson-actions';
import { LessonTimeZoneProvider } from './lesson-timezone';

/**
 * Puts Reschedule and Cancel on the lessons the signed-in person may change
 * wherever ui-web shows a lesson (calendar details, classroom Sessions). Which
 * lessons those are comes from `GET /booking/:orgId/my-lessons`; everyone else
 * sees no actions. After a change the page's data is refreshed.
 */
export function MyLessonActionsProvider({
  orgId,
  timeZone,
  api: injectedApi,
  onChanged,
  children,
}: {
  orgId: string;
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

  const render = React.useCallback(
    ({
      lessonRef,
      layout,
      onDone,
    }: {
      lessonRef: string;
      layout: 'dialog' | 'card';
      onDone?: () => void;
    }) => {
      const lesson = lessons.get(lessonRef);
      if (!lesson) return null;
      return (
        <LessonActions
          lesson={lesson}
          ops={api}
          layout={layout}
          onChanged={async (message) => {
            toast.success(message);
            onDone?.();
            await Promise.all([load(), onChanged?.()]);
            router.refresh();
          }}
        />
      );
    },
    [api, lessons, load, onChanged, router],
  );

  return (
    <LessonTimeZoneProvider timeZone={timeZone}>
      <LessonActionsProvider render={render}>{children}</LessonActionsProvider>
    </LessonTimeZoneProvider>
  );
}
