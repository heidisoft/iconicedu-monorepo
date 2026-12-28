import type {
  ApproveTutorPayRequestPayload,
  ClassroomBillingVM,
  PublishClassroomPricesPayload,
  DayAvailability,
  SubmitTutorPayRequestPayload,
  TutorPayRequestVM,
  PendingTutorCancellationTermsVM,
  PendingTutorRateVM,
  PriceTableClassVM,
  PriceTableVM,
  SavePriceTablePayload,
  SavePriceTableResultVM,
  SetTutorPayCurrencyPayload,
  RateChangeMovedVM,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPeriodsVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorCancellationTermsValues,
  TutorCancellationTermsVM,
  TutorPayOptionsVM,
  TutorPricingWithBoundsVM,
  TutorRateApprovalPreviewVM,
} from '@iconicedu/shared-types';

type ApiClient = {
  get<T>(path: string, params?: Record<string, string | undefined>): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
};

const tutorBase = (orgId: string) => `/booking/${encodeURIComponent(orgId)}/tutor`;
const pricingBase = (orgId: string) => `/billing/${encodeURIComponent(orgId)}/pricing`;

const payRequestsBase = (orgId: string) =>
  `/billing/${encodeURIComponent(orgId)}/tutor-pay-requests`;

const cancellationTermsBase = (orgId: string) =>
  `/billing/${encodeURIComponent(orgId)}/tutor-cancellation-terms`;

/** Typed calls for the signed-in tutor's calendar, away times and rates (TASK-029/037/038). */
export function tutorBookingApi(api: ApiClient, orgId: string) {
  return {
    calendar: (weekStart?: string) =>
      api.get<TutorCalendarVM>(`${tutorBase(orgId)}/calendar`, { weekStart }),
    saveAvailability: (availability: DayAvailability) =>
      api.put<{ availability: DayAvailability }>(`${tutorBase(orgId)}/availability`, {
        availability,
      }),
    listAway: () => api.get<TutorAwayPeriodsVM>(`${tutorBase(orgId)}/away-periods`),
    previewAway: (input: TutorAwayPeriodInput) =>
      api.post<TutorAwayPreviewVM>(`${tutorBase(orgId)}/away-periods/preview`, input),
    createAway: (input: TutorAwayPeriodInput) =>
      api.post<TutorAwayPeriodVM>(`${tutorBase(orgId)}/away-periods`, input),
    updateAway: (id: string, input: TutorAwayPeriodInput) =>
      api.put<TutorAwayPeriodVM>(
        `${tutorBase(orgId)}/away-periods/${encodeURIComponent(id)}`,
        input,
      ),
    removeAway: (id: string) =>
      api.delete<{ id: string; removed: boolean }>(
        `${tutorBase(orgId)}/away-periods/${encodeURIComponent(id)}`,
      ),
    cancellationTerms: () =>
      api.get<TutorCancellationTermsVM>(`${cancellationTermsBase(orgId)}/self`),
    submitCancellationTerms: (input: TutorCancellationTermsValues) =>
      api.post<TutorCancellationTermsVM>(`${cancellationTermsBase(orgId)}/self`, input),
    /** ADR-043 §2: the tutor's own rates by subject and grade, and what each class pays them. */
    priceTable: (asOf: string) =>
      api.get<PriceTableVM>(`${pricingBase(orgId)}/tutor-rates/self/price-table`, {
        asOf,
      }),
    priceTableClasses: (asOf: string) =>
      api.get<PriceTableClassVM[]>(
        `${pricingBase(orgId)}/tutor-rates/self/price-table/classes`,
        { asOf },
      ),
    payRequest: () => api.get<TutorPayRequestVM | null>(`${payRequestsBase(orgId)}/self`),
    payOptions: () =>
      api.get<TutorPayOptionsVM>(`${payRequestsBase(orgId)}/self/options`),
    askForPay: (input: SubmitTutorPayRequestPayload) =>
      api.post<TutorPayRequestVM>(`${payRequestsBase(orgId)}/self`, input),
  };
}

export type TutorBookingApi = ReturnType<typeof tutorBookingApi>;

/** Whose price table: one tutor's, or a subject's defaults. */
export type PriceTableOf = { tutorProfileId: string } | { subjectId: string };

const priceTablePath = (orgId: string, of: PriceTableOf) =>
  `${pricingBase(orgId)}/${
    'tutorProfileId' in of
      ? `tutors/${encodeURIComponent(of.tutorProfileId)}`
      : `subjects/${encodeURIComponent(of.subjectId)}`
  }/price-table`;

/** Billing staff: one tutor's rates and terms, price tables, and classrooms' prices. */
export function tutorRatesAdminApi(api: ApiClient, orgId: string) {
  return {
    rates: (tutorProfileId: string, asOf: string) =>
      api.get<TutorPricingWithBoundsVM>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/rates`,
        { asOf },
      ),
    /** ADR-043 §1: a tutor's prices by subject and grade, or a subject's defaults. */
    priceTable: (
      of: PriceTableOf,
      query: { asOf: string; payCurrency?: string; familyCurrency?: string },
    ) => api.get<PriceTableVM>(priceTablePath(orgId, of), query),
    savePriceTable: (of: PriceTableOf, input: SavePriceTablePayload) =>
      api.post<SavePriceTableResultVM>(priceTablePath(orgId, of), input),
    /** The tutor's classes, with what each pays and earns now (ADR-043 §7). */
    priceTableClasses: (tutorProfileId: string, asOf: string) =>
      api.get<PriceTableClassVM[]>(
        `${priceTablePath(orgId, { tutorProfileId })}/classes`,
        { asOf },
      ),
    setBookingTerms: (
      tutorProfileId: string,
      input: {
        subjectId: string;
        effectiveFrom: string;
        paymentOption: 'lesson_credit' | 'pay_after';
        introductoryOffer: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
        reason: string;
      },
    ) =>
      api.post<{ id: string }>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/booking-terms`,
        input,
      ),
    /** ADR-026 step 2: pay the tutor in another currency from a month. */
    setPayCurrency: (tutorProfileId: string, input: SetTutorPayCurrencyPayload) =>
      api.post<{ id: string }>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/pay-currency`,
        input,
      ),
    /** One classroom's billing: its enrollment, prices and pricing history. */
    classroomBilling: (classroomId: string, asOf: string) =>
      api.get<ClassroomBillingVM>(
        `${pricingBase(orgId)}/classrooms/${encodeURIComponent(classroomId)}`,
        { asOf },
      ),
    /** ADR-042 §2: the tutor's pay and the family's price in a class, or for one student in it. */
    setClassroomPrices: (classroomId: string, input: PublishClassroomPricesPayload) =>
      api.post<{ ids: string[] } & RateChangeMovedVM>(
        `${pricingBase(orgId)}/classrooms/${encodeURIComponent(classroomId)}/prices`,
        input,
      ),
  };
}

export type TutorRatesAdminApi = ReturnType<typeof tutorRatesAdminApi>;

/** Staff review of the cancellation terms tutors propose (ADR-020). */
export function tutorCancellationTermsApprovalsApi(api: ApiClient, orgId: string) {
  return {
    listPending: () =>
      api.get<PendingTutorCancellationTermsVM[]>(
        `${cancellationTermsBase(orgId)}/pending`,
      ),
    decide: (id: string, input: { decision: 'approved' | 'declined'; reason: string }) =>
      api.post<{ status: 'approved' | 'declined' }>(
        `${cancellationTermsBase(orgId)}/${encodeURIComponent(id)}/decision`,
        input,
      ),
  };
}

export type TutorCancellationTermsApprovalsApi = ReturnType<
  typeof tutorCancellationTermsApprovalsApi
>;

/** Staff review of tutor rates awaiting approval. */
export function tutorRateApprovalsApi(api: ApiClient, orgId: string) {
  return {
    listPending: () =>
      api.get<PendingTutorRateVM[]>(`${pricingBase(orgId)}/tutor-rates/pending`),
    /** What approving would do to the enrolled family's price (#369). */
    preview: (settingId: string) =>
      api.get<TutorRateApprovalPreviewVM>(
        `${pricingBase(orgId)}/tutor-rates/${encodeURIComponent(settingId)}/preview`,
      ),
    approve: (settingId: string, reason: string) =>
      api.post<{ status: string } & RateChangeMovedVM>(
        `${pricingBase(orgId)}/tutor-rates/${encodeURIComponent(settingId)}/approve`,
        { reason },
      ),
    decline: (settingId: string, reason: string) =>
      api.post<{ status: 'declined' }>(
        `${pricingBase(orgId)}/tutor-rates/${encodeURIComponent(settingId)}/decline`,
        { reason },
      ),
  };
}

export type TutorRateApprovalsApi = ReturnType<typeof tutorRateApprovalsApi>;

/** The pay tutors ask for (ADR-026 step 2c, ADR-043 §2), and staff review of it. */
export function tutorPayRequestsApi(api: ApiClient, orgId: string) {
  return {
    listPending: () => api.get<TutorPayRequestVM[]>(`${payRequestsBase(orgId)}/pending`),
    approve: (id: string, input: ApproveTutorPayRequestPayload) =>
      api.post<{
        request: TutorPayRequestVM;
        rates: Array<{
          subjectId: string;
          subject: string;
          gradeIds: string[] | null;
          hourlyRateMinor: number;
        }>;
        paidInOtherCurrency: boolean;
      }>(`${payRequestsBase(orgId)}/${encodeURIComponent(id)}/approve`, input),
    decline: (id: string, reason: string) =>
      api.post<TutorPayRequestVM>(
        `${payRequestsBase(orgId)}/${encodeURIComponent(id)}/decline`,
        {
          reason,
        },
      ),
  };
}

export type TutorPayRequestsApi = ReturnType<typeof tutorPayRequestsApi>;
