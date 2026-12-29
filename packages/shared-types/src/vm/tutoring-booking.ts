import type { UnavailableFamilyCurrencyVM } from './family-currency';
import type { WeekdayVM } from './class-schedule';
import type { AutoReloadAmounts, CheckoutCardOffer } from './family-billing';

export const TUTORING_PAYMENT_OPTIONS = ['lesson_credit', 'pay_after'] as const;
export type TutoringPaymentOption = (typeof TUTORING_PAYMENT_OPTIONS)[number];

export const TUTORING_INTRODUCTORY_OFFERS = [
  'none',
  'first_recurring_lesson_free',
  'first_week_free',
] as const;
export type TutoringIntroductoryOffer = (typeof TUTORING_INTRODUCTORY_OFFERS)[number];

export const FIRST_CREDIT_PURCHASE_OPTIONS = [
  'first_lesson',
  'rest_of_month',
  'this_and_next_month',
  'lesson_count',
] as const;
export type FirstCreditPurchaseOption = (typeof FIRST_CREDIT_PURCHASE_OPTIONS)[number];

export interface BookingIntervalVM {
  startAt: string;
  endAt: string;
}

export interface BookingLessonVM extends BookingIntervalVM {
  /** Lesson date in the organization's billing timezone (YYYY-MM-DD). */
  billingDate: string;
  /** What the family pays for the lesson, discounts applied and tax included. */
  priceMinor: number;
  /** Tax within `priceMinor`, present only when the organization charges tax (REQ-017). */
  taxMinor?: number;
  /** Academy-funded introductory discount included in this price. */
  introductoryDiscountMinor?: number;
  /** Automatic offers (ADR-023) included in this price, before tax. */
  offerDiscountMinor?: number;
}

/** An automatic offer (ADR-023) a booking gets. */
export interface AppliedOfferVM {
  offerType: 'family' | 'weekly_plan' | 'new_child';
  label: string;
  basisPoints: number;
}

/** The next automatic offer the learner can reach by booking one more weekly class. */
export interface NextOfferVM {
  offerType: 'weekly_plan';
  label: string;
  basisPoints: number;
  /** More weekly classes the learner needs after this booking. */
  classesNeeded: number;
}

export interface WeeklySlotVM {
  tutor: { profileId: string; displayName: string };
  weekday: WeekdayVM;
  tutorLocalTime: string;
  tutorTimezone: string;
  /** Weekday and time in the family's display timezone for the first lesson. */
  displayWeekday: WeekdayVM;
  displayLocalTime: string;
  /** Family-owned weekly recurrence selected in the display timezone. */
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
  /** True when a daylight-saving change moves later lessons to a different local time. */
  displayTimeVaries: boolean;
  durationMinutes: number;
  currency: string;
  paymentOption: TutoringPaymentOption;
  introductoryOffer?: TutoringIntroductoryOffer;
  firstLessonPriceMinor: number;
  lessons: BookingLessonVM[];
  /** Automatic offers in these prices; absent when none apply. */
  offers?: AppliedOfferVM[];
  skippedForClosure: BookingIntervalVM[];
  /** Send back when holding the slot; a changed price or schedule returns a fresh quote. */
  quoteVersion: string;
}

export type WeeklySlotSearchVM =
  | {
      status: 'ready';
      weekStart: string;
      displayTimezone: string;
      slots: WeeklySlotVM[];
      nextTutorCursor: string | null;
    }
  | { status: 'grade_required' }
  | { status: 'not_offered' };

/** A tutor a family can pick before searching that tutor's weekly times. */
export interface BookableTutorVM {
  tutorProfileId: string;
  displayName: string;
}

export type BookableTutorsVM =
  | { status: 'ready'; tutors: BookableTutorVM[] }
  | { status: 'grade_required' }
  | { status: 'not_offered' };

export interface TutorCodeLookupVM {
  tutorProfileId: string;
  displayName: string;
}

export interface FirstCreditPurchaseQuoteVM {
  option: FirstCreditPurchaseOption;
  /** Starts of the lessons this option funds, from the hold's quote. Older holds may omit them. */
  coveredLessonStarts?: string[];
  /** First quoted lesson outside the option, or null when it covers the whole quote. */
  nextLessonOutsidePurchase?: BookingLessonVM | null;
  lessonCount: number;
  lessonsMinor: number;
  availableCreditAppliedMinor: number;
  chargeTodayMinor: number;
  isDefault: boolean;
}

export interface IntroductoryOfferQuoteVM {
  type: Exclude<TutoringIntroductoryOffer, 'none'>;
  /** The first free lesson. */
  lessonStartAt: string;
  /** Total saved across the free lessons, tax included. */
  discountMinor: number;
  /** How many lessons the offer makes free (1, or up to 2 for `first_week_free`). */
  freeLessonCount?: number;
}

export interface PayAfterEstimateVM {
  /** Lessons in the first billing month, labelled as an estimate. */
  firstBillEstimateMinor: number;
  firstBillMonth: string;
  /** Date the first bill is issued after the month closes and the completion cutoff passes. */
  firstBillIssueDate: string;
  firstBillDueDate: string;
}

/** The pay-after-lessons terms shown with a hold. Accepting must echo `version`. */
export interface PayAfterTermsVM {
  /** Changes whenever the terms document or any term shown below changes. */
  version: string;
  documentVersion: string;
  cancellationCutoffHours: number;
  lateCancellationBillable: boolean;
  /** Late cancellations a month that are not charged; absent when there are none. */
  lateCancelAllowancePerMonth?: number;
  /** True when moving a lesson late is treated like cancelling it late; absent otherwise. */
  lateMovesCount?: true;
  noShowBillable: boolean;
  completionCutoffDays: number;
  dueWindowDays: number;
  gracePeriodDays: number;
  estimate: PayAfterEstimateVM;
}

/** Versioned credit protections shown when a family books with lesson credit. */
export interface LessonCreditTermsVM {
  /** Changes whenever the terms document or any term shown below changes. */
  version: string;
  documentVersion: string;
  cancellationCutoffHours: number;
  /** Late cancellations a month that are not charged; absent when there are none. */
  lateCancelAllowancePerMonth?: number;
  /** True when moving a lesson late is treated like cancelling it late; absent otherwise. */
  lateMovesCount?: true;
  paidCreditRefundableWhenUnused: true;
  promotionalCreditRefundable: false;
  creditExpires: false;
}

/** The classroom a confirmed booking becomes; `setting_up` until it is created. */
export interface BookingClassroomVM {
  status: 'setting_up' | 'ready';
  classroomId: string | null;
  /** Channel for opening a classroom provisioned by this booking. */
  channelId?: string;
}

/** The family's card as booking shows it; null when the academy takes no online payments. */
export interface BookingCardOfferVM {
  /** The billing family the card is saved for. */
  familyId: string;
  savedCard: { brand: string | null; last4: string | null } | null;
  autopay: boolean;
  /** Amounts to offer auto-reload with, counting this class; null when it is not offered. */
  autoReload?: AutoReloadAmounts | null;
}

/** What booking can still offer this family. */
export function bookingCheckoutCardOffer(
  hold: Pick<BookingHoldVM, 'cardOffer'>,
): CheckoutCardOffer | null {
  const offer = hold.cardOffer;
  if (!offer) return null;
  return {
    savedCard: offer.savedCard,
    autopay: !offer.autopay,
    autoReload: offer.autoReload ?? null,
  };
}

export interface BookingHoldVM {
  holdId: string;
  approvedRebooking?: { learnerProfileId: string; subjectId: string };
  replacementBooking?: {
    learnerProfileId: string;
    subjectId: string;
  };
  status: 'held' | 'confirmed' | 'expired' | 'released';
  expiresAt: string;
  paymentOption: TutoringPaymentOption;
  currency: string;
  quoteVersion: string;
  lessons: BookingLessonVM[];
  introductoryOffer?: IntroductoryOfferQuoteVM | null;
  /** Automatic offers in these prices; absent when none apply. */
  offers?: AppliedOfferVM[];
  /** Shown at review: one more weekly class reaches this saving. */
  nextOffer?: NextOfferVM | null;
  firstPurchaseOptions: FirstCreditPurchaseQuoteVM[];
  selectedFirstPurchase: FirstCreditPurchaseOption | null;
  payAfterEstimate: PayAfterEstimateVM | null;
  payAfterTerms: PayAfterTermsVM | null;
  /** Null for pay-after bookings and holds created before these terms existed. */
  lessonCreditTerms?: LessonCreditTermsVM | null;
  enrollmentId: string | null;
  classroom: BookingClassroomVM | null;
  /** Only when a guardian creates or opens the hold: whether to ask for a card or offer autopay. */
  cardOffer?: BookingCardOfferVM | null;
}

/** What a guardian can book (TASK-003): learners, and subjects open for booking. */
export interface BookingOptionsVM {
  /** The organization's billing currency; null until billing is set up. */
  currency: string | null;
  learners: Array<{
    learnerProfileId: string;
    displayName: string | null;
    /** Slot search needs the learner's grade first. */
    gradeRequired: boolean;
  }>;
  /**
   * Subjects a family can book now: an offering exists and at least one
   * active tutor teaches the subject. Other subjects go through a class request.
   */
  subjects: Array<{
    subjectId: string;
    name: string;
    paymentOption: TutoringPaymentOption;
  }>;
  /**
   * The organization's other active subjects: no tutor teaches them yet, so a
   * family asks for one with a class request from booking instead.
   */
  requestableSubjects: Array<{ subjectId: string; name: string }>;
  /** The family waits for its currency (ADR-043 §3): every subject is a class request. */
  unavailableCurrency?: UnavailableFamilyCurrencyVM | null;
  /** The academy-wide family offer, for the add-a-child prompt; absent when off. */
  familyOffer?: { label: string; basisPoints: number; minChildren: number } | null;
}

/** What a family can pay for first when it pays ahead, as booking names it. */
export const FIRST_PURCHASE_LABELS: Record<FirstCreditPurchaseOption, string> = {
  first_lesson: 'First lesson',
  rest_of_month: 'Rest of this month',
  this_and_next_month: 'This month and next',
  lesson_count: 'A set number of lessons',
};
