import type { TutorEarningsVM } from '@iconicedu/shared-types';
import { apiGet } from './http-client';

/**
 * The signed-in tutor's earnings (apps/api `billing/:orgId/tutor-earnings/me`,
 * TASK-031). Answers 404 while tutoring booking is off and 403 for anyone who
 * is not an active tutor, which is how the app decides to show Earnings.
 */
export const fetchMyTutorEarnings = (orgId: string, month?: string) =>
  apiGet<TutorEarningsVM>(
    `/billing/${encodeURIComponent(orgId)}/tutor-earnings/me`,
    month ? { month } : undefined,
  );
