import type {
  ChooseClassOfferChildResultVM,
  ClassOfferTimesQuery,
  ClassOfferTimesVM,
  CreateClassOfferPayload,
  FamilyClassOfferVM,
  FamilyClassOffersVM,
  TutorClassOfferVM,
  TutorClassOffersVM,
} from '@iconicedu/shared-types';
import { apiGet, apiPost } from './http-client';

const tutor = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/tutor/class-offers`;
const family = (orgId: string, familyId: string) =>
  `/booking/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/class-offers`;

/** New classes a tutor offers a family they teach (apps/api `class-offers`, ADR-032 §7). */
export const fetchTutorClassOffers = (orgId: string) =>
  apiGet<TutorClassOffersVM>(tutor(orgId));
export const fetchClassOfferTimes = (orgId: string, query: ClassOfferTimesQuery) =>
  apiGet<ClassOfferTimesVM>(`${tutor(orgId)}/times`, { ...query });
export const offerClass = (orgId: string, input: CreateClassOfferPayload) =>
  apiPost<TutorClassOfferVM>(tutor(orgId), input);
export const withdrawClassOffer = (orgId: string, offerId: string) =>
  apiPost<TutorClassOfferVM>(
    `${tutor(orgId)}/${encodeURIComponent(offerId)}/withdraw`,
    {},
  );

export const fetchFamilyClassOffers = (orgId: string, familyId: string) =>
  apiGet<FamilyClassOffersVM>(family(orgId, familyId));
export const chooseClassOfferChild = (
  orgId: string,
  familyId: string,
  offerId: string,
  learnerProfileId: string,
) =>
  apiPost<ChooseClassOfferChildResultVM>(
    `${family(orgId, familyId)}/${encodeURIComponent(offerId)}/choose`,
    { learnerProfileId },
  );
export const declineClassOffer = (
  orgId: string,
  familyId: string,
  offerId: string,
  reason?: string,
) =>
  apiPost<FamilyClassOfferVM>(
    `${family(orgId, familyId)}/${encodeURIComponent(offerId)}/decline`,
    reason ? { reason } : {},
  );
