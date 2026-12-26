import type {
  CancelLessonPayload,
  LessonChangeResultVM,
  StaffSessionVM,
  TutorCancelLessonPayload,
  TutorRescheduleCheckVM,
  TutorRescheduleLessonPayload,
} from '@iconicedu/shared-types';
import { familyBillingApi } from '@iconicedu/web/lib/billing/family-billing.api';

type ApiClient = Parameters<typeof familyBillingApi>[0];

/**
 * Lesson changes wherever a lesson is shown (calendar, classroom, Billing): the
 * family's calls from Billing, plus the classroom tutor's own
 * (`booking/:orgId/tutor/enrollments/:enrollmentId/lessons`) and what staff need to
 * change any session (`booking/:orgId/admin`).
 */
export function lessonsApi(api: ApiClient, orgId: string) {
  const tutorLessons = (enrollmentId: string) =>
    `/booking/${encodeURIComponent(orgId)}/tutor/enrollments/${encodeURIComponent(enrollmentId)}/lessons`;
  return {
    ...familyBillingApi(api, orgId),
    tutorRescheduleOptions: (enrollmentId: string, occurrenceKey: string) =>
      api.get<Array<{ startAt: string; endAt: string }>>(
        `${tutorLessons(enrollmentId)}/reschedule-options?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
      ),
    tutorRescheduleCheck: (
      enrollmentId: string,
      occurrenceKey: string,
      startAt: string,
    ) =>
      api.get<TutorRescheduleCheckVM>(
        `${tutorLessons(enrollmentId)}/reschedule-check?occurrenceKey=${encodeURIComponent(occurrenceKey)}&startAt=${encodeURIComponent(startAt)}`,
      ),
    tutorCancel: (enrollmentId: string, input: TutorCancelLessonPayload) =>
      api.post<LessonChangeResultVM>(`${tutorLessons(enrollmentId)}/cancel`, input),
    tutorReschedule: (enrollmentId: string, input: TutorRescheduleLessonPayload) =>
      api.post<LessonChangeResultVM>(`${tutorLessons(enrollmentId)}/reschedule`, input),
    staffSession: (scheduleId: string, occurrenceKey: string) =>
      api.get<StaffSessionVM>(
        `/booking/${encodeURIComponent(orgId)}/admin/sessions/${encodeURIComponent(scheduleId)}?occurrenceKey=${encodeURIComponent(occurrenceKey)}`,
      ),
    staffCancel: (enrollmentId: string, input: CancelLessonPayload) =>
      api.post<LessonChangeResultVM>(
        `/booking/${encodeURIComponent(orgId)}/admin/enrollments/${encodeURIComponent(enrollmentId)}/lessons/cancel`,
        input,
      ),
  };
}

export type LessonsApi = ReturnType<typeof lessonsApi>;
