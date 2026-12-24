'use client';

import { useCallback } from 'react';
import { LessonTallyCard } from '@iconicedu/web/components/lessons/lesson-tally-card';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { lessonTallyApi } from '@iconicedu/web/lib/api/lesson-tally';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

/** A tutor's lesson counts on their admin page, for staff with the tutors report. */
export function TutorLessonTally({
  orgId,
  tutorProfileId,
}: {
  orgId: string;
  tutorProfileId: string;
}) {
  const load = useCallback(
    (period: { from: string; to: string }) =>
      lessonTallyApi.read(createApiClient(createSupabaseBrowserClient()), orgId, {
        ...period,
        tutorProfileId,
      }),
    [orgId, tutorProfileId],
  );
  return (
    <LessonTallyCard
      title="Lessons"
      description="Each classroom this tutor teaches, counted the way the tutor and families see it. Select a number to see its lessons."
      load={load}
    />
  );
}
