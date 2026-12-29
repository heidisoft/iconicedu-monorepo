import type {
  BookableTutorsVM,
  BookingHoldVM,
  BookingOptionsVM,
  CheckoutCardPayload,
  CheckoutStartVM,
  CheckoutStateVM,
  CheckoutUi,
  ClassRequestPayload,
  FirstCreditPurchaseOption,
  TutorCodeLookupVM,
  WeekdayVM,
  WeeklySlotSearchVM,
} from '@iconicedu/shared-types';
import { checkoutStatePath } from '@iconicedu/web/lib/payments/checkout.api';
import { getLocalDate } from '@iconicedu/utils';

type ApiClient = {
  get<T>(path: string, params?: Record<string, string | undefined>): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
};

const base = (orgId: string) => `/booking/${encodeURIComponent(orgId)}`;

/** Typed calls for family self-booking (apps/api `booking/:orgId`). */
export function bookingApi(api: ApiClient, orgId: string) {
  return {
    options: () => api.get<BookingOptionsVM>(`${base(orgId)}/options`),
    /** Where a payment started on our own page stands (ADR-030). */
    checkoutState: (sessionId: string) =>
      api.get<CheckoutStateVM>(checkoutStatePath(orgId, sessionId)),
    /**
     * Asks the team for a class nobody can book yet (apps/api
     * `onboarding/class-request`); returns the request conversation.
     */
    requestClass: (input: ClassRequestPayload) =>
      api.post<{ success: boolean; channelId: string }>('/onboarding/class-request', {
        ...input,
        orgId,
      }),
    /** REQ-001: sets a learner's missing grade; returns the refreshed options. */
    setLearnerGrade: (learnerProfileId: string, gradeLevel: string) =>
      api.put<BookingOptionsVM>(
        `${base(orgId)}/learners/${encodeURIComponent(learnerProfileId)}/grade`,
        { gradeLevel },
      ),
    searchSlots: (query: {
      learnerProfileId: string;
      subjectId: string;
      weekStart: string;
      displayTimezone: string;
      tutorCode?: string;
      tutorProfileId?: string;
      afterTutorProfileId?: string;
    }) => api.get<WeeklySlotSearchVM>(`${base(orgId)}/slots`, query),
    /** Browse by teacher: tutors who teach this subject at the learner's grade. */
    listTutors: (query: { learnerProfileId: string; subjectId: string }) =>
      api.get<BookableTutorsVM>(`${base(orgId)}/tutors`, query),
    lookupTutorCode: (input: { learnerProfileId: string; code: string }) =>
      api.post<TutorCodeLookupVM>(`${base(orgId)}/tutor-code`, input),
    createHold: (input: {
      operationKey: string;
      learnerProfileId: string;
      subjectId: string;
      tutorProfileId: string;
      firstLessonAt: string;
      quoteVersion: string;
      recurrenceWeekday: WeekdayVM;
      recurrenceLocalTime: string;
      recurrenceTimezone: string;
      firstPurchase?: FirstCreditPurchaseOption;
      /** The tutor code searched with, recorded for attribution (ADR-032). */
      tutorCode?: string;
    }) => api.post<BookingHoldVM>(`${base(orgId)}/holds`, input),
    getHold: (holdId: string) =>
      api.get<BookingHoldVM>(`${base(orgId)}/holds/${encodeURIComponent(holdId)}`),
    releaseHold: (holdId: string) =>
      api.post<BookingHoldVM>(
        `${base(orgId)}/holds/${encodeURIComponent(holdId)}/release`,
        {},
      ),
    acceptPayAfter: (holdId: string, termsVersion: string) =>
      api.post<BookingHoldVM>(
        `${base(orgId)}/holds/${encodeURIComponent(holdId)}/accept-pay-after`,
        { termsVersion },
      ),
    /** Credit on hand covers the first purchase (`chargeTodayMinor` 0): book without paying. */
    confirmWithCredit: (holdId: string) =>
      api.post<BookingHoldVM>(
        `${base(orgId)}/holds/${encodeURIComponent(holdId)}/confirm-with-credit`,
        {},
      ),
    startCheckout: (
      holdId: string,
      input: {
        quoteVersion: string;
        returnPath: string;
        ui?: CheckoutUi;
      } & CheckoutCardPayload,
    ) =>
      api.post<CheckoutStartVM>(
        `${base(orgId)}/holds/${encodeURIComponent(holdId)}/checkout`,
        input,
      ),
    /** Saves a card, on our own page or Stripe's; nothing is charged. What was accepted with it is then on. */
    addCard: (
      familyId: string,
      input: {
        currency: string;
        returnPath: string;
        ui?: CheckoutUi;
      } & CheckoutCardPayload,
    ) =>
      api.post<CheckoutStartVM>(
        `/billing/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/billing/card`,
        input,
      ),
    /** Turns autopay on for the card the family already saved. */
    turnOnAutopay: (familyId: string, input: { currency: string; consentText: string }) =>
      api.put<unknown>(
        `/billing/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/billing/autopay`,
        { ...input, enabled: true },
      ),
    /** The same for auto-reload; the first reload waits, as when accepted at checkout. */
    turnOnAutoReload: (
      familyId: string,
      input: { currency: string } & NonNullable<CheckoutCardPayload['autoReload']>,
    ) =>
      api.put<unknown>(
        `/billing/${encodeURIComponent(orgId)}/families/${encodeURIComponent(familyId)}/billing/auto-reload`,
        { ...input, enabled: true, atCheckout: true },
      ),
  };
}

const WEEKDAY_NAMES: Record<WeekdayVM, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};

/** "Every Tuesday at 5:00 PM" from a slot's display weekday and HH:MM time. */
export function weeklyLabel(weekday: WeekdayVM, localTime: string) {
  const [hours, minutes] = localTime.split(':').map(Number) as [number, number];
  const time = new Date(Date.UTC(2000, 0, 1, hours, minutes)).toLocaleTimeString(
    'en-US',
    {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    },
  );
  return `Every ${WEEKDAY_NAMES[weekday]} at ${time}`;
}

/** A lesson start shown in the family's timezone, e.g. "Tue, Jan 5". */
export function lessonDateLabel(startAt: string, timezone: string) {
  return new Date(startAt).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: timezone,
  });
}

/**
 * Where a booking search starts: today in `timezone`, as YYYY-MM-DD. A search covers
 * the 7 days from there, so the first one never opens on a week that is mostly over.
 */
export function searchStartOf(now: Date, timezone: string) {
  return getLocalDate(now.toISOString(), timezone) ?? now.toISOString().slice(0, 10);
}

/** A day of the 7 from `weekStart`, e.g. "Jan 5". */
export function weekDateLabel(weekStart: string, dayOffset: number) {
  const date = new Date(`${weekStart}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + dayOffset);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function addWeeks(weekStart: string, weeks: number) {
  const day = new Date(`${weekStart}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + weeks * 7);
  return day.toISOString().slice(0, 10);
}

export { FIRST_PURCHASE_LABELS } from '@iconicedu/shared-types';
