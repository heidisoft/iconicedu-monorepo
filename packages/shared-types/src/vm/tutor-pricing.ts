import type { FamilyPricingRuleVersionsVM } from './family-pricing';
import type { TutoringIntroductoryOffer } from './tutoring-booking';

export interface TutorRateVersionVM {
  amountMinor: number;
  effectiveFrom: string;
}

/** The tutor's latest request for a rate, when staff declined it. */
export interface TutorDeclinedRateVM extends TutorRateVersionVM {
  reason: string;
}

export interface TutorSubjectRateVM {
  subjectId: string;
  subject: string;
  /** What applies without the tutor's own rate: the subject's, else the academy's (ADR-042). */
  defaultRate: TutorRateVersionVM | null;
  /** Where `defaultRate` was set; absent when there is none. */
  defaultRateSource?: 'subject' | 'academy';
  currentRate: TutorRateVersionVM | null;
  upcomingRate: TutorRateVersionVM | null;
  pendingRate: TutorRateVersionVM | null;
  /** Absent once the tutor has a newer rate or request there. */
  declinedRate?: TutorDeclinedRateVM | null;
  bookingTerms: TutorBookingTermsVM | null;
  /** The subject's tutor-rate policy in force on the requested date. */
  rateBounds?: TutorRateBoundsVM | null;
  /** Staff only (ADR-035): this tutor's family pricing override in the subject. */
  familyPricing?: FamilyPricingRuleVersionsVM;
  /** Staff only: what a family booking this tutor in this subject pays now, per hour. */
  hourlyPrice?: TutorHourlyPriceVM | null;
}

/** A family price per hour (ADR-026), in force and next. `amountMinor` 0 ends one. */
export interface FamilyPriceVersionsVM {
  current: TutorRateVersionVM | null;
  upcoming: TutorRateVersionVM | null;
}

/**
 * One hour with this tutor as a new booking is priced today, before
 * discounts and tax: the family price, the tutor's pay and the academy's
 * margin, which is negative when the tutor costs more than the price.
 */
export interface TutorHourlyPriceVM {
  /** In the billing currency, like `tutorPayMinor` and `marginMinor`. */
  familyMinor: number;
  tutorPayMinor: number;
  marginMinor: number;
  /**
   * ADR-026 step 2: when the tutor is paid in another currency, their pay in it
   * and the exchange rate used (pay units per billing unit). `rateEstimated`
   * is true until the month's rate is locked.
   */
  payCurrency?: string;
  tutorPayLocalMinor?: number;
  rate?: string;
  rateEstimated?: boolean;
  /** Which setting set the margin, most specific first. */
  source:
    | 'student_family_price'
    | 'classroom_family_price'
    | 'classroom_margin'
    | 'tutor_subject_family_price'
    | 'tutor_subject_margin'
    | 'tutor_family_price'
    | 'tutor_margin'
    | 'subject_family_price'
    | 'subject'
    | 'organization_family_price'
    | 'organization';
}

export interface TutorBookingTermsVM {
  paymentOption: 'lesson_credit' | 'pay_after';
  introductoryOffer: TutoringIntroductoryOffer;
  effectiveFrom: string;
  /** True when the organization/subject offering supplies the current value. */
  inherited: boolean;
}

/**
 * A classroom the tutor teaches now, with their own rate there. Their
 * classroom rate overrides their subject rate for that classroom; the
 * academy's classroom rate (agreed with staff) applies when it is newer.
 */
export interface TutorClassroomRateVM {
  classroomId: string;
  classroom: string;
  learnerDisplayName: string | null;
  /** The subject whose rate applies without a classroom rate. */
  subjectId: string | null;
  /** The subject taught now; its rate policy covers this classroom. */
  subject: string | null;
  /** The taught subject's tutor-rate policy in force on the requested date. */
  rateBounds?: TutorRateBoundsVM | null;
  /** False while the classroom awaits activation; its rate applies once it is in billing. */
  inBilling: boolean;
  academyRate: TutorRateVersionVM | null;
  /** The next rate staff saved for this classroom, before it starts (ADR-042 §1). */
  academyUpcomingRate?: TutorRateVersionVM | null;
  currentRate: TutorRateVersionVM | null;
  upcomingRate: TutorRateVersionVM | null;
  pendingRate: TutorRateVersionVM | null;
  /** Absent once the tutor has a newer rate or request there. */
  declinedRate?: TutorDeclinedRateVM | null;
  /**
   * Staff only (ADR-026, ADR-042): the family price per hour for this one
   * classroom, which comes before the tutor's and the subject's. In a group
   * class each student's family pays it.
   */
  familyPrice?: FamilyPriceVersionsVM;
}

export interface TutorPricingVM {
  /** The currency the tutor's rates are in: their pay currency (ADR-026). */
  currency: string;
  /**
   * The currency families are billed in. Family prices and the hourly split
   * are in it. Equal to `currency` unless the tutor is paid in another one.
   */
  billingCurrency?: string;
  asOf: string;
  subjects: TutorSubjectRateVM[];
  classrooms: TutorClassroomRateVM[];
}

/** The tenant's tutor rate bounds in force on the requested date (TASK-029). */
export interface TutorRateBoundsVM {
  effectiveFrom: string;
  minimumMinor: number;
  maximumMinor: number;
  allowTutorSubmission: boolean;
  requireStaffApproval: boolean;
}

/** A tutor's family pricing overrides in one family currency (ADR-035 phase 3b). */
export interface TutorFamilyPricingInCurrencyVM {
  currency: string;
  familyPricing: FamilyPricingRuleVersionsVM;
  subjects: Array<{ subjectId: string; familyPricing: FamilyPricingRuleVersionsVM }>;
}

export interface TutorPricingWithBoundsVM extends TutorPricingVM {
  /** Staff only (ADR-035): this tutor's family pricing override for all subjects. */
  familyPricing?: FamilyPricingRuleVersionsVM;
  /**
   * Staff only (ADR-035 phase 3b): the tutor's overrides set in each enabled
   * family currency. Absent when none is enabled.
   */
  familyPricingInCurrencies?: TutorFamilyPricingInCurrencyVM[];
  /** Staff only (ADR-026 step 2): a pay currency starting from a later month. */
  upcomingPayCurrency?: { currency: string; effectiveMonth: string } | null;
  /** ADR-026 step 2c: the tutor's latest pay request (staff, and the tutor for their own). */
  payRequest?: TutorPayRequestVM | null;
  /** @deprecated The first subject's policy, for older apps. Read `rateBounds` on each subject and classroom. */
  bounds: TutorRateBoundsVM | null;
}

/** The cancellation terms a tutor proposes and the academy approves (ADR-020). */
export interface TutorCancellationTermsValues {
  /** Late family cancellations forgiven per class and month (0 to 10). */
  lateCancelAllowancePerMonth: number;
  /** Moving a lesson after the cutoff counts as a late cancellation. */
  lateMovesCount: boolean;
}

export interface TutorCancellationTermsVM {
  /** In force for new bookings; null while the academy's own settings apply. */
  approved: (TutorCancellationTermsValues & { since: string }) | null;
  pending: (TutorCancellationTermsValues & { submittedAt: string }) | null;
  /** The latest request when the academy declined it. */
  declined: (TutorCancellationTermsValues & { reason: string; decidedAt: string }) | null;
}

/** A tutor's cancellation terms waiting for staff. */
export interface PendingTutorCancellationTermsVM extends TutorCancellationTermsValues {
  id: string;
  tutorProfileId: string;
  tutorDisplayName: string | null;
  submittedAt: string;
  /** In force now; null while the academy's own settings apply. */
  current: TutorCancellationTermsValues | null;
}

/** Tutor wording of the terms, shared by web, mobile and the staff review. */
export const TUTOR_CANCELLATION_TERMS_COPY = {
  title: 'Cancellation terms',
  intro:
    'Choose how flexible you are with late changes. The academy approves your terms, and they apply to classes booked after that. Classes already booked keep their terms.',
  allowance: 'Late cancellations forgiven each month, per class',
  allowanceHelp:
    'The family isn’t charged and can take a make-up. The academy pays you a share for the time you kept free, and the rest if the make-up is taught.',
  lateMoves: 'Count late moves as late cancellations',
  lateMovesHelp:
    'On: moving a lesson after the cutoff uses the family’s monthly allowance, and you earn your share. Once it’s used, they can’t move late if late cancellations are charged. Off: families can move a lesson late for free.',
  academyDefault: 'The academy’s own settings apply to your classes.',
  describe: (terms: TutorCancellationTermsValues) =>
    `${terms.lateCancelAllowancePerMonth === 0 ? 'No late cancellations' : terms.lateCancelAllowancePerMonth === 1 ? 'One late cancellation' : `${terms.lateCancelAllowancePerMonth} late cancellations`} forgiven a month. Late moves ${terms.lateMovesCount ? 'count' : 'don’t count'}.`,
} as const;

/** A tutor rate awaiting staff approval, with the names staff need to decide. */
export interface PendingTutorRateVM {
  id: string;
  subjectId: string | null;
  subject: string | null;
  tutorProfileId: string | null;
  tutorDisplayName: string | null;
  /** Set when the tutor asked for a rate in one classroom rather than a whole subject. */
  classroomId: string | null;
  classroom: string | null;
  currency: string;
  effectiveFrom: string;
  amountMinor: number;
  createdAt: string;
}

/** One lesson's price in a classroom, in minor units. */
export interface ClassroomRatePriceVM {
  /** What the family pays, after discounts and tax. */
  familyMinor: number;
  tutorPayMinor: number;
  marginMinor: number;
}

/** Staff only: what approving a tutor's classroom rate does to the enrolled family (#369). */
export interface TutorRateApprovalPreviewVM {
  currency: string;
  requestedFrom: string;
  /** Null when no enrolled family's price changes. */
  change: {
    /** Later than `requestedFrom` when an increase waits for the family's notice. */
    effectiveFrom: string;
    noticeDays: number;
    before: ClassroomRatePriceVM;
    after: ClassroomRatePriceVM;
    /** The first scheduled lesson at the new price (ISO), or null when none is scheduled soon. */
    firstLessonAt: string | null;
    billingTimezone: string;
    /** An existing classroom rate that stops the start date from moving; approval is refused. */
    blockedBy: string | null;
  } | null;
}

/**
 * What a tutor sees before sending their own classroom rate (#369): their pay
 * and the start date. It never carries the family's price or the margin.
 */
export interface TutorOwnRatePreviewVM {
  currency: string;
  requestedFrom: string;
  /** Staff must approve it, so a start date moved for notice counts from the approval. */
  requiresApproval: boolean;
  /** Null when no enrolled family's price changes: the rate applies as dated. */
  change: {
    /** Later than `requestedFrom` when an increase waits for the family's notice. */
    effectiveFrom: string;
    noticeDays: number;
    tutorPayBeforeMinor: number;
    tutorPayAfterMinor: number;
    /** The first scheduled lesson at the new rate (ISO), or null when none is scheduled soon. */
    firstLessonAt: string | null;
    billingTimezone: string;
    /** An existing classroom rate that stops the start date from moving; the rate is refused. */
    blockedBy: string | null;
  } | null;
}

/** Tutor wording of their classroom rate preview, shared by web and mobile. */
export function describeTutorRatePreview(
  { change, requestedFrom, requiresApproval }: TutorOwnRatePreviewVM,
  money: (amountMinor: number) => string,
): { blocked: boolean; text: string } {
  const onceApproved = requiresApproval ? ' once staff approve it' : '';
  if (!change)
    return {
      blocked: false,
      text: `Starts ${requestedFrom}${onceApproved}. It doesn't change what a family pays now.`,
    };
  if (change.blockedBy)
    return {
      blocked: true,
      text: `This can't start on ${requestedFrom}. The family needs ${change.noticeDays} days' notice, until ${change.effectiveFrom}, but another rate for this classroom starts on ${change.blockedBy}. Choose a later date.`,
    };
  const start =
    change.effectiveFrom === requestedFrom
      ? `Starts ${change.effectiveFrom}${onceApproved}.`
      : `It raises the family's price, so they get ${change.noticeDays} days' notice. ${
          requiresApproval
            ? `If staff approve it today, it starts ${change.effectiveFrom}; later if they approve it later.`
            : `It starts ${change.effectiveFrom}.`
        }`;
  const firstLesson = change.firstLessonAt
    ? `First lesson at this rate: ${new Intl.DateTimeFormat('en', {
        dateStyle: 'medium',
        timeZone: change.billingTimezone,
      }).format(new Date(change.firstLessonAt))}.`
    : 'No lesson is scheduled soon after that.';
  return {
    blocked: false,
    text: `You earn ${money(change.tutorPayBeforeMinor)} → ${money(change.tutorPayAfterMinor)} per lesson. ${start} ${firstLesson}`,
  };
}

/** Present on a rate change whose start moved so the family gets its notice. */
export interface RateChangeMovedVM {
  effectiveFrom?: string;
  noticeDays?: number;
}

/** The sentence that says when a saved rate starts, and why it is later than asked. */
export function rateStartMessage(requestedFrom: string, saved: unknown) {
  const moved = (saved ?? {}) as RateChangeMovedVM;
  return moved.effectiveFrom
    ? `It raises the family's price, so it applies to lessons from ${moved.effectiveFrom}, after ${moved.noticeDays} days' notice.`
    : `It applies to lessons from ${requestedFrom}.`;
}

/** ADR-026 step 2: pay a tutor in another currency from the first of a month. */
export interface SetTutorPayCurrencyPayload {
  currency: string;
  /** YYYY-MM; this month or later. */
  effectiveMonth: string;
  reason: string;
}

/** One pay month's exchange rate for a pay currency (ADR-026 step 2). */
export interface PayFxRateVM {
  payCurrency: string;
  billingCurrency: string;
  /** YYYY-MM */
  month: string;
  /** Units of the pay currency per one unit of the billing currency; null when none is set yet. */
  rate: string | null;
  source: 'feed' | 'manual' | 'staff' | null;
  /** True once a lesson charge uses the rate: it can no longer change. */
  locked: boolean;
  /** Today's rate, as a guide for staff; null when unavailable. */
  todayRate: string | null;
  /** Tutors paid in this currency this month. */
  tutorCount: number;
}

export interface PublishPayFxRatePayload {
  payCurrency: string;
  /** YYYY-MM */
  month: string;
  /** Pay units per one billing unit, e.g. "300.25". */
  rate: string;
  reason: string;
}

/** ADR-026 step 2c: what a tutor asked to be paid at sign-up, and what staff decided. */
export type TutorPayRequestStatus = 'pending' | 'approved' | 'declined' | 'replaced';

export interface TutorPayRequestVM {
  id: string;
  tutorProfileId: string;
  tutorDisplayName: string | null;
  currency: string;
  /** Per hour, in `currency` minor units. */
  hourlyRateMinor: number;
  note: string | null;
  status: TutorPayRequestStatus;
  createdAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  /** What staff approved, which can differ from what was asked. */
  approvedCurrency: string | null;
  approvedHourlyRateMinor: number | null;
  /** YYYY-MM */
  approvedEffectiveMonth: string | null;
  /** The organization's billing currency, so a screen can show whether a family price is needed. */
  billingCurrency: string;
  /**
   * Staff's pending list only: the subjects the tutor teaches, each of which
   * gets a rate when the request is approved.
   */
  subjects?: TutorPayRequestSubjectVM[];
}

export interface TutorPayRequestSubjectVM {
  subjectId: string;
  subject: string;
  /** The lesson length the hourly rate is scaled to for this subject. */
  baseMinutes: number;
}

/**
 * Tutor wording of their own pay request (ADR-026 step 2c), shared by web and
 * mobile. Null for a request a newer one replaced.
 */
export function describeOwnPayRequest(
  request: TutorPayRequestVM,
  money: (amountMinor: number, currency: string) => string,
): string | null {
  const asked = `${money(request.hourlyRateMinor, request.currency)} an hour`;
  if (request.status === 'pending')
    return `You asked to be paid ${asked}. The academy will review it with you; until then the rates below apply.`;
  if (request.status === 'approved' && request.approvedCurrency) {
    const approved = `${money(request.approvedHourlyRateMinor ?? 0, request.approvedCurrency)} an hour`;
    const month = request.approvedEffectiveMonth
      ? new Intl.DateTimeFormat('en', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(`${request.approvedEffectiveMonth}-01T00:00:00.000Z`))
      : null;
    return `Your pay of ${approved} was approved${month ? ` from ${month}` : ''}${
      approved === asked ? '' : ` (you asked for ${asked})`
    }. Each subject's rate below is that for its lesson length.`;
  }
  if (request.status === 'declined')
    return `Your request to be paid ${asked} was declined${
      request.decisionReason ? `: ${request.decisionReason}` : ''
    }. Talk to the academy about your pay.`;
  return null;
}

export interface SubmitTutorPayRequestPayload {
  currency: string;
  /** Per hour, in `currency` minor units. */
  hourlyRateMinor: number;
  note?: string;
}

export interface ApproveTutorPayRequestPayload {
  currency: string;
  /** Per hour, in `currency` minor units. Each subject's rate is this for its base lesson length. */
  hourlyRateMinor: number;
  /**
   * A different hourly rate for some subjects (for example more for middle
   * school than elementary). Subjects left out get `hourlyRateMinor`.
   */
  subjectHourlyRates?: Array<{ subjectId: string; hourlyRateMinor: number }>;
  /** YYYY-MM; this month or later. */
  effectiveMonth: string;
  reason: string;
}

export interface DeclineTutorPayRequestPayload {
  reason: string;
}

/** One change in a classroom's pricing audit trail, newest first. */
export interface ClassroomBillingAuditEventVM {
  id: string;
  action: string;
  createdAt: string;
  actorKind: string;
  actorName: string | null;
  reason: string;
  kind: string | null;
  currency: string | null;
  amountMinor: number | null;
  marginUnit: 'fixed' | 'percentage' | null;
  effectiveFrom: string | null;
  /** Set when a rise was moved later so the family gets notice first. */
  requestedFrom: string | null;
  tutorAgreement: string | null;
  /** ADR-042: the student it is for, when it isn't for the whole class. */
  learnerName: string | null;
}

/** The family enrolled in a classroom through booking. */
export interface ClassroomBillingEnrollmentVM {
  id: string;
  status: 'active' | 'paused' | 'withdrawn';
  familyId: string;
  familyName: string | null;
  learnerName: string | null;
  subject: string | null;
  paymentOption: 'lesson_credit' | 'pay_after';
  billingStartDate: string;
}

/** One student of a classroom: their billing, and their own prices in it (ADR-042 §4). */
export interface ClassroomStudentBillingVM {
  learnerProfileId: string;
  learnerName: string | null;
  /** Null while the student isn't in billing yet. */
  enrollment: ClassroomBillingEnrollmentVM | null;
  /** The tutor's pay for this student in a group class, per lesson; replaces their share of the class's. */
  tutorPay: FamilyPriceVersionsVM;
  /** What this student's family pays per hour, instead of the class's family price. */
  familyPrice: FamilyPriceVersionsVM;
  /** What one hour costs now, with every price of the class and the student. */
  hourlyPrice: TutorHourlyPriceVM | null;
}

/**
 * ADR-042 §2: what the tutor is paid and the family pays in one class, or for
 * one student in it. Leave one out to keep it; an amount of 0 ends it, so the
 * next level's price applies again.
 */
export interface PublishClassroomPricesPayload {
  learnerProfileId?: string;
  /** Per lesson of the subject's base length, in the tutor's pay currency. */
  tutorPay?: { currency: string; amountMinor: number };
  /** Per hour, in the family's billing currency. */
  familyPrice?: { currency: string; amountMinor: number };
  /** YYYY-MM-DD */
  effectiveFrom: string;
  reason: string;
}

/**
 * Billing staff: one classroom's billing on its admin page. `rates` is this
 * classroom's entry in its tutor's rates, so both screens show the same prices.
 */
export interface ClassroomBillingVM {
  classroomId: string;
  asOf: string;
  /** Only active classrooms are priced on their own. */
  priceable: boolean;
  /** More than one student can be in it, so each can have their own prices. */
  group: boolean;
  /** The lesson length the tutor's rate is for, in minutes. */
  baseMinutes: number | null;
  students: ClassroomStudentBillingVM[];
  tutor: { profileId: string; name: string | null } | null;
  /** The tutor's pay currency: classroom rates are in it. */
  rateCurrency: string | null;
  /** The currency families are billed in: classroom family prices are in it. */
  billingCurrency: string | null;
  rates: TutorClassroomRateVM | null;
  /** The tutor's rate for the classroom's subject, used without a classroom rate. */
  subjectRate: TutorRateVersionVM | null;
  /** What one hour costs a family without any price of the class's own. */
  hourlyPrice: TutorHourlyPriceVM | null;
  history: ClassroomBillingAuditEventVM[];
}
