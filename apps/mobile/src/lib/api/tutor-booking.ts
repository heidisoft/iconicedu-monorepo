import type {
  DayAvailability,
  SubmitTutorPayRequestPayload,
  TutorPayRequestVM,
  TutorPayOptionsVM,
  PriceTableClassVM,
  PriceTableVM,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPeriodsVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorCancellationTermsValues,
  TutorCancellationTermsVM,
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

const payRequests = (orgId: string) =>
  `/billing/${encodeURIComponent(orgId)}/tutor-pay-requests/self`;

/** ADR-043 §2: the rates a tutor asks for, at sign-up or later. */
export const submitOwnPayRequest = (orgId: string, input: SubmitTutorPayRequestPayload) =>
  apiPost<TutorPayRequestVM>(payRequests(orgId), input);

export const fetchOwnPayRequest = (orgId: string) =>
  apiGet<TutorPayRequestVM | null>(payRequests(orgId));

export const fetchOwnPayOptions = (orgId: string) =>
  apiGet<TutorPayOptionsVM>(`${payRequests(orgId)}/options`);

const cancellationTerms = (orgId: string) =>
  `/billing/${encodeURIComponent(orgId)}/tutor-cancellation-terms/self`;

export const fetchOwnCancellationTerms = (orgId: string) =>
  apiGet<TutorCancellationTermsVM>(cancellationTerms(orgId));

export const submitOwnCancellationTerms = (
  orgId: string,
  input: TutorCancellationTermsValues,
) => apiPost<TutorCancellationTermsVM>(cancellationTerms(orgId), input);

/** ADR-043 §2: the tutor's own rates by subject and grade, and what each class pays them. */
export const fetchOwnPriceTable = (orgId: string, asOf: string) =>
  apiGet<PriceTableVM>(`${pricing(orgId)}/tutor-rates/self/price-table`, { asOf });

export const fetchOwnPriceTableClasses = (orgId: string, asOf: string) =>
  apiGet<PriceTableClassVM[]>(`${pricing(orgId)}/tutor-rates/self/price-table/classes`, {
    asOf,
  });
