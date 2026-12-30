import type {
  ApproveTutorPayoutPayload,
  MarginReportGroup,
  MarginReportVM,
  PublishPayTimingOverridePayload,
  RecordTutorPayoutPayload,
  VoidTutorPayoutPayload,
  ResolveCoverUpPayload,
  StaffCoverUpsVM,
  TutorEarningKind,
  TutorEarningStatus,
  TutorEarningsExportVM,
  TutorEarningsReportVM,
  StaffTutorEarningsVM,
  TutorEarningsVM,
  TutorPayoutMethod,
  TutorPayoutEvidence,
  TutorPayoutReviewsVM,
  TutorPayoutVM,
  TutorPayTiming,
  TutorPayTimingOverrideVM,
} from '@iconicedu/shared-types';

type QueryParams = Record<string, string | number | boolean | null | undefined>;

type ApiClient = {
  get<T>(
    path: string,
    params?: QueryParams,
    options?: { cache?: RequestCache },
  ): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
};

const NO_STORE = { cache: 'no-store' as const };
const id = encodeURIComponent;

/** The tutor's own earnings (apps/api `billing/:orgId/tutor-earnings/me`). */
export function tutorEarningsApi(api: ApiClient, orgId: string) {
  return {
    mine: (month?: string) =>
      api.get<TutorEarningsVM>(
        `/billing/${id(orgId)}/tutor-earnings/me`,
        month ? { month } : {},
        NO_STORE,
      ),
  };
}

export type TutorEarningsApi = ReturnType<typeof tutorEarningsApi>;

/** Staff tutor earnings: report, margins, payroll CSV, payouts, cover-ups and pay timing. */
export function staffTutorEarningsApi(api: ApiClient, orgId: string) {
  const base = `/billing/${id(orgId)}/tutor-earnings`;
  return {
    /** One tutor's earnings, for the role or a team that looks after them (ADR-037). */
    tutor: (tutorProfileId: string, month?: string) =>
      api.get<StaffTutorEarningsVM>(
        `${base}/tutors/${id(tutorProfileId)}`,
        month ? { month } : {},
        NO_STORE,
      ),
    report: (month: string) =>
      api.get<TutorEarningsReportVM>(`${base}/report`, { month }, NO_STORE),
    exportPayroll: (month: string) =>
      api.get<TutorEarningsExportVM>(`${base}/report/export`, { month }, NO_STORE),
    margins: (month: string, groupBy: MarginReportGroup) =>
      api.get<MarginReportVM>(`${base}/margins`, { month, groupBy }, NO_STORE),
    payouts: (month?: string) =>
      api.get<{ payouts: TutorPayoutVM[] }>(
        `${base}/payouts`,
        month ? { month } : {},
        NO_STORE,
      ),
    /** Each tutor's month as staff check it before paying (ADR-044). */
    payoutReviews: (month: string) =>
      api.get<TutorPayoutReviewsVM>(`${base}/payout-reviews`, { month }, NO_STORE),
    approvePayout: (payload: ApproveTutorPayoutPayload) =>
      api.post<{ id: string }>(`${base}/payout-reviews`, payload),
    recordPayout: (payload: RecordTutorPayoutPayload) =>
      api.post<{ id: string }>(`${base}/payouts`, payload),
    voidPayout: (payoutId: string, payload: VoidTutorPayoutPayload) =>
      api.post<{ id: string; voided: true; replacementId: string | null }>(
        `${base}/payouts/${id(payoutId)}/void`,
        payload,
      ),
    coverUps: () => api.get<StaffCoverUpsVM>(`${base}/cover-ups`, {}, NO_STORE),
    resolveCoverUp: (coverUpId: string, payload: ResolveCoverUpPayload) =>
      api.post<{ id: string }>(`${base}/cover-ups/${id(coverUpId)}/resolve`, payload),
    payTiming: () =>
      api.get<{ overrides: TutorPayTimingOverrideVM[] }>(
        `${base}/pay-timing`,
        {},
        NO_STORE,
      ),
    publishPayTiming: (payload: PublishPayTimingOverridePayload) =>
      api.post<{ id: string }>(`${base}/pay-timing`, payload),
  };
}

export type StaffTutorEarningsApi = ReturnType<typeof staffTutorEarningsApi>;

export const EARNING_STATUS_LABELS: Record<TutorEarningStatus, string> = {
  earned: 'Earned',
  pending: 'Pending',
  scheduled: 'Scheduled',
  not_paid: 'Not paid',
};

export const EARNING_KIND_LABELS: Record<TutorEarningKind, string> = {
  lesson: 'Lesson',
  cover_up: 'Cover-up',
  cover_up_owed: 'Cover-up owed',
  late_cancel: 'Late cancellation',
};

export const PAYOUT_EVIDENCE_LABELS: Record<TutorPayoutEvidence, string> = {
  family: 'Confirmed by the family',
  staff: 'Confirmed by staff',
  tutor_only: 'Only the tutor confirmed',
  nobody: 'Nobody confirmed',
  not_needed: 'No confirmation needed',
};

export const PAYOUT_METHOD_LABELS: Record<TutorPayoutMethod, string> = {
  bank_transfer: 'Bank transfer',
  cash: 'Cash',
  cheque: 'Cheque',
  payroll: 'Payroll',
  other: 'Other',
};

/** "2026-12" → "December 2026". */
export function monthLabel(month: string, locale?: string) {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return date.toLocaleDateString(locale ?? 'en', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Saves the payroll CSV the API returned as a file. */
export function downloadCsv(file: TutorEarningsExportVM) {
  const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.click();
  URL.revokeObjectURL(url);
}
