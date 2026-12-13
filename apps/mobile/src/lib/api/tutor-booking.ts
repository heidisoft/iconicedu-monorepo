import type {
  DayAvailability,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPeriodsVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorCancellationTermsValues,
  TutorCancellationTermsVM,
  TutorPricingWithBoundsVM,
} from '@iconicedu/shared-types';
import { apiDelete, apiGet, apiPost, apiPut } from './http-client';

const tutor = (orgId: string) => `/booking/${encodeURIComponent(orgId)}/tutor`;
const pricing = (orgId: string) => `/billing/${encodeURIComponent(orgId)}/pricing`;

/**
 * The signed-in tutor's booking readiness (apps/api `booking/:orgId/tutor`,
 * `billing/:orgId/pricing/tutor-rates/self`). The calendar answers 404 while
 * tutoring booking is off for the organization, which hides Teaching.
 */
export const fetchTutorCalendar = (orgId: string, weekStart?: string) =>
  apiGet<TutorCalendarVM>(`${tutor(orgId)}/calendar`, { weekStart });

export const saveTutorAvailability = (orgId: string, availability: DayAvailability) =>
  apiPut<{ availability: DayAvailability }>(`${tutor(orgId)}/availability`, {
    availability,
  });

export const fetchTutorAwayPeriods = (orgId: string) =>
  apiGet<TutorAwayPeriodsVM>(`${tutor(orgId)}/away-periods`);

export const previewTutorAway = (orgId: string, input: TutorAwayPeriodInput) =>
  apiPost<TutorAwayPreviewVM>(`${tutor(orgId)}/away-periods/preview`, input);

export const createTutorAway = (orgId: string, input: TutorAwayPeriodInput) =>
  apiPost<TutorAwayPeriodVM>(`${tutor(orgId)}/away-periods`, input);

export const updateTutorAway = (orgId: string, id: string, input: TutorAwayPeriodInput) =>
  apiPut<TutorAwayPeriodVM>(
    `${tutor(orgId)}/away-periods/${encodeURIComponent(id)}`,
    input,
  );

export const removeTutorAway = (orgId: string, id: string) =>
  apiDelete<{ id: string; removed: boolean }>(
    `${tutor(orgId)}/away-periods/${encodeURIComponent(id)}`,
  );

const cancellationTerms = (orgId: string) =>
  `/billing/${encodeURIComponent(orgId)}/tutor-cancellation-terms/self`;

export const fetchOwnCancellationTerms = (orgId: string) =>
  apiGet<TutorCancellationTermsVM>(cancellationTerms(orgId));

export const submitOwnCancellationTerms = (
  orgId: string,
  input: TutorCancellationTermsValues,
) => apiPost<TutorCancellationTermsVM>(cancellationTerms(orgId), input);

export const fetchOwnTutorRates = (orgId: string, asOf: string) =>
  apiGet<TutorPricingWithBoundsVM>(`${pricing(orgId)}/tutor-rates/self`, { asOf });

export const submitOwnTutorRate = (
  orgId: string,
  input: {
    subjectId: string;
    currency: string;
    amount: number;
    effectiveFrom: string;
    reason: string;
  },
) => apiPost<{ id: string }>(`${pricing(orgId)}/tutor-rates/self`, input);
