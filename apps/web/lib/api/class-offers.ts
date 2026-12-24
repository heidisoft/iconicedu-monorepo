import type {
  ClassOfferTimesQuery,
  ClassOfferTimesVM,
  CreateClassOfferPayload,
  StaffClassOfferVM,
  StaffClassOffersVM,
  TutorClassOfferVM,
  TutorClassOffersVM,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';

type ApiClient = ReturnType<typeof createApiClient>;

const tutor = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/tutor/class-offers`;
const staff = (orgId: string) =>
  `/booking/${encodeURIComponent(orgId)}/admin/class-offers`;

/** New classes a tutor offers a family they teach (apps/api `class-offers`, ADR-032 §7). */
export const classOffersApi = {
  tutorList: (api: ApiClient, orgId: string) =>
    api.get<TutorClassOffersVM>(tutor(orgId), undefined, { cache: 'no-store' }),
  times: (api: ApiClient, orgId: string, query: ClassOfferTimesQuery) =>
    api.get<ClassOfferTimesVM>(
      `${tutor(orgId)}/times`,
      { ...query },
      { cache: 'no-store' },
    ),
  offer: (api: ApiClient, orgId: string, input: CreateClassOfferPayload) =>
    api.post<TutorClassOfferVM>(tutor(orgId), input),
  withdraw: (api: ApiClient, orgId: string, offerId: string) =>
    api.post<TutorClassOfferVM>(
      `${tutor(orgId)}/${encodeURIComponent(offerId)}/withdraw`,
      {},
    ),
  staffList: (api: ApiClient, orgId: string) =>
    api.get<StaffClassOffersVM>(staff(orgId), undefined, { cache: 'no-store' }),
  approve: (api: ApiClient, orgId: string, offerId: string) =>
    api.post<StaffClassOfferVM>(
      `${staff(orgId)}/${encodeURIComponent(offerId)}/approve`,
      {},
    ),
  staffDecline: (api: ApiClient, orgId: string, offerId: string, reason: string) =>
    api.post<StaffClassOfferVM>(
      `${staff(orgId)}/${encodeURIComponent(offerId)}/decline`,
      { reason },
    ),
};
