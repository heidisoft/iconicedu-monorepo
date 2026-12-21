import type {
  ApproveTutorPayRequestPayload,
  ClassroomBillingVM,
  DayAvailability,
  SubmitTutorPayRequestPayload,
  TutorPayRequestVM,
  PendingTutorCancellationTermsVM,
  PendingTutorRateVM,
  PublishTutorFamilyPricePayload,
  PublishTutorMarginPayload,
  SetTutorPayCurrencyPayload,
  RateChangeMovedVM,
  TutorAwayPeriodInput,
  TutorAwayPeriodVM,
  TutorAwayPeriodsVM,
  TutorAwayPreviewVM,
  TutorCalendarVM,
  TutorCancellationTermsValues,
  TutorCancellationTermsVM,
  TutorOwnRatePreviewVM,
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
    rates: (asOf: string) =>
      api.get<TutorPricingWithBoundsVM>(`${pricingBase(orgId)}/tutor-rates/self`, {
        asOf,
      }),
    submitRate: (input: {
      subjectId: string;
      currency: string;
      amount: number;
      effectiveFrom: string;
      reason: string;
    }) => api.post<{ id: string }>(`${pricingBase(orgId)}/tutor-rates/self`, input),
    submitClassroomRate: (
      classroomId: string,
      input: { currency: string; amount: number; effectiveFrom: string; reason: string },
    ) =>
      api.post<{ id: string; approved: boolean } & RateChangeMovedVM>(
        `${pricingBase(orgId)}/tutor-rates/self/classrooms/${encodeURIComponent(classroomId)}`,
        input,
      ),
    /** What the rate would do before the tutor sends it (#369). */
    previewClassroomRate: (
      classroomId: string,
      input: { currency: string; amount: number; effectiveFrom: string },
    ) =>
      api.post<TutorOwnRatePreviewVM>(
        `${pricingBase(orgId)}/tutor-rates/self/classrooms/${encodeURIComponent(classroomId)}/preview`,
        input,
      ),
  };
}

export type TutorBookingApi = ReturnType<typeof tutorBookingApi>;

interface RateChangeInput {
  currency: string;
  amount: number;
  effectiveFrom: string;
  reason: string;
}

/** Billing staff: one tutor's rates, with direct subject rates and classroom agreements. */
export function tutorRatesAdminApi(api: ApiClient, orgId: string) {
  return {
    rates: (tutorProfileId: string, asOf: string) =>
      api.get<TutorPricingWithBoundsVM>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/rates`,
        { asOf },
      ),
    setSubjectRate: (
      input: RateChangeInput & { subjectId: string; tutorProfileId: string },
    ) => api.post<{ id: string }>(`${pricingBase(orgId)}/tutor-rates`, input),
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
    /** ADR-026: what families pay per hour for this tutor, or the tutor in one subject. */
    setFamilyPrice: (tutorProfileId: string, input: PublishTutorFamilyPricePayload) =>
      api.post<{ id: string }>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/family-prices`,
        input,
      ),
    /**
     * ADR-027: the academy's margin for this tutor, or the tutor in one subject.
     * To go back to subject or academy pricing, set a family price of 0 instead.
     */
    setTutorMargin: (tutorProfileId: string, input: PublishTutorMarginPayload) =>
      api.post<{ id: string }>(
        `${pricingBase(orgId)}/tutors/${encodeURIComponent(tutorProfileId)}/margins`,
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
    setClassroomRate: (
      classroomId: string,
      input: RateChangeInput & { tutorAgreement: string },
    ) =>
      api.post<{ id: string } & RateChangeMovedVM>(
        `${pricingBase(orgId)}/classrooms/${encodeURIComponent(classroomId)}/overrides`,
        { ...input, kind: 'classroom_rate' },
      ),
    /**
     * ADR-026: one family's price per hour for this classroom, in the billing
     * currency. A rise is moved later so the family gets its notice.
     */
    setClassroomFamilyPrice: (classroomId: string, input: RateChangeInput) =>
      api.post<{ id: string } & RateChangeMovedVM>(
        `${pricingBase(orgId)}/classrooms/${encodeURIComponent(classroomId)}/overrides`,
        { ...input, kind: 'classroom_family_price' },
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

/** ADR-026 step 2c: the pay a tutor asks for at sign-up, and staff review of it. */
export function tutorPayRequestsApi(api: ApiClient, orgId: string) {
  return {
    own: () => api.get<TutorPayRequestVM | null>(`${payRequestsBase(orgId)}/self`),
    submit: (input: SubmitTutorPayRequestPayload) =>
      api.post<TutorPayRequestVM>(`${payRequestsBase(orgId)}/self`, input),
    listPending: () => api.get<TutorPayRequestVM[]>(`${payRequestsBase(orgId)}/pending`),
    approve: (id: string, input: ApproveTutorPayRequestPayload) =>
      api.post<{
        request: TutorPayRequestVM;
        rates: Array<{
          subjectId: string;
          subject: string;
          hourlyRateMinor: number;
          amount: number;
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
