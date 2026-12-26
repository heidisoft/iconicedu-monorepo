import type { LessonTallyVM } from '@iconicedu/shared-types';
import { apiGet } from './http-client';

/**
 * The signed-in person's lesson counts over a period, as tutor or family
 * (apps/api `booking/:orgId/lesson-tally`, ADR-032 §4).
 */
export const fetchMyLessonTally = (orgId: string, period: { from: string; to: string }) =>
  apiGet<LessonTallyVM>(`/booking/${encodeURIComponent(orgId)}/lesson-tally`, period);
