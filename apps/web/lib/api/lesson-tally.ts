import type { LessonTallyVM } from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

export interface LessonTallyRequest {
  from: string;
  to: string;
  /** Staff only: one tutor's bookings. */
  tutorProfileId?: string;
  /** Staff only: one family's bookings. */
  familyId?: string;
}

/** Lesson counts over a period (apps/api `lesson-tally`, ADR-032 §4). */
export const lessonTallyApi = {
  read: (api: ApiClient, orgId: string, request: LessonTallyRequest) =>
    api.get<LessonTallyVM>(
      `/booking/${encodeURIComponent(orgId)}/lesson-tally`,
      Object.fromEntries(
        Object.entries(request).filter(([, value]) => value != null),
      ) as Record<string, string>,
      { cache: 'no-store' },
    ),
};
