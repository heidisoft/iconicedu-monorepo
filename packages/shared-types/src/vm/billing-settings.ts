import type { FamilyCurrenciesVM } from './family-currency';
/** Staff billing settings screen (TASK-027): what is in effect now and what is scheduled. */

export type PriceAdjustmentUnit = 'fixed' | 'percentage';

export const DISCOUNT_SCOPES = [
  'organization',
  'subject',
  'classroom',
  'family',
] as const;
export type DiscountScopeVM = (typeof DISCOUNT_SCOPES)[number];

/** ADR-023: automatic offer types staff can switch on. */
export const AUTOMATIC_OFFER_TYPES = [
  'family',
  'weekly_plan',
  /** ADR-024: N or more lessons in a month, paid back as credit after the month. */
  'monthly_lessons',
  /** ADR-024: a newly added child's first N weeks, when a sibling is in classes. */
  'new_child',
  /** ADR-024: bonus promotional credit on a manual top-up, once a month. Academy-wide. */
  'topup_bonus',
] as const;
export type AutomaticOfferType = (typeof AUTOMATIC_OFFER_TYPES)[number];

/** Where an automatic offer applies; the most specific scope in effect wins. */
export const AUTOMATIC_OFFER_SCOPES = [
  'organization',
  'subject',
  'tutor',
  'tutor_subject',
  'classroom',
] as const;
export type AutomaticOfferScope = (typeof AUTOMATIC_OFFER_SCOPES)[number];

export const OFFER_COMBINATION_MODES = ['best_single', 'add_up'] as const;
export type OfferCombinationMode = (typeof OFFER_COMBINATION_MODES)[number];

export interface EffectiveRowVM {
  id: string;
  effectiveFrom: string;
  /** True for the row in effect today; false for one scheduled to start later. */
  current: boolean;
}

export interface BillingSettingsRowVM extends EffectiveRowVM {
  currency: string;
  billingTimezone: string;
  selfHoldMinutes: number;
  staffHoldHours: number;
  noticeWindowDays: number;
  completionCutoffDays: number;
  dueWindowDays: number;
  gracePeriodDays: number;
  refundTargetBusinessDays: number;
  paymentAllowanceWeeks: number;
  newClassNoticeDays: number;
  /** Days of notice before a classroom rate change raises an enrolled family's price; 0 is off. */
  rateChangeNoticeDays: number;
  monthEndReview: 'auto_send' | 'staff_review';
  /**
   * Stripe Checkout Adaptive Pricing: families may pay in their local currency.
   * Stripe adds its conversion fee to what the family pays; recorded amounts stay
   * in `currency`.
   */
  adaptivePricing?: boolean;
  /** Bounds families choose credit top-ups and auto-reload within. */
  creditTopUpMinMinor?: number;
  creditTopUpMaxMinor?: number;
  autoReloadWeeklyCapMaxMinor?: number;
  autoReloadMaxPerDay?: number;
}

export interface ClassOfferingRowVM extends EffectiveRowVM {
  subjectId: string | null;
  durationMinutes: number;
  baseMinutes: number;
  bookingHorizonWeeks: number;
  cancellationCutoffHours: number;
  lateCancellationBillable: boolean;
  /** Late cancellations per class and month that are not charged; 0 is off. */
  lateCancelAllowancePerMonth: number;
  lateCancelMakeUpDays: number;
  /** The tutor's share of the lesson's pay for a forgiven cancellation, in basis points. */
  lateCancelTutorShareBps: number;
  /** Hours from now before the earliest time a family can move a lesson to. */
  familyMoveNoticeHours: number;
  noShowBillable: boolean;
  defaultPaymentOption: 'lesson_credit' | 'pay_after';
  allowedFirstPurchases: string[];
  defaultFirstPurchase: string;
  firstPurchaseLessonCount: number | null;
  introductoryOffer?: 'none' | 'first_recurring_lesson_free' | 'first_week_free';
}

export interface PricingDefaultRowVM extends EffectiveRowVM {
  /**
   * A `*_family_price` row is an hourly price for families (ADR-026): the margin
   * is what is left after tutor pay. At one level the newer of a margin and a
   * family price wins. `amount` 0 ends a family price.
   */
  kind: /** ADR-042 §3: a tutor's pay where neither they nor the subject has a rate. */
    | 'organization_rate'
    | 'subject_rate'
    | 'subject_margin'
    | 'organization_margin'
    | 'subject_family_price'
    | 'organization_family_price';
  subjectId: string | null;
  currency: string;
  amount: number;
  marginUnit: PriceAdjustmentUnit | null;
}

export interface RateBoundsRowVM extends EffectiveRowVM {
  /** Null for the academy's range, used where a subject has none in the currency. */
  subjectId?: string | null;
  currency: string;
  /** Per hour, like `maximum`. */
  minimum: number;
  maximum: number;
  allowTutorSubmission: boolean;
  requireStaffApproval: boolean;
}

export interface DiscountRowVM extends EffectiveRowVM {
  scope: DiscountScopeVM;
  /** Subject, classroom or billing family id; null for the organization. */
  scopeId: string | null;
  currency: string;
  unit: PriceAdjustmentUnit;
  /** Minor units for a fixed discount, basis points for a percentage. Zero ends the discount. */
  amount: number;
  label: string | null;
}

export interface AutomaticOfferRowVM extends EffectiveRowVM {
  offerType: AutomaticOfferType;
  scope: AutomaticOfferScope;
  subjectId: string | null;
  tutorProfileId: string | null;
  classroomId: string | null;
  /** False switches the offer off for this scope, even when a wider scope has it on. */
  enabled: boolean;
  /**
   * Children (family), weekly classes per child (weekly plan), lessons per child
   * in a month (monthly lessons) or weeks (new child). Unused for a top-up bonus.
   */
  minCount: number;
  basisPoints: number;
  /** The smallest top-up a top-up bonus rewards. */
  minAmountMinor?: number | null;
  /** What families see, such as "Family discount". */
  label: string;
}

export interface OfferCombinationRowVM extends EffectiveRowVM {
  mode: OfferCombinationMode;
  /** The most several offers take off one lesson together, for `add_up`. */
  capBasisPoints: number;
}

/** Staff publish an automatic offer rule (ADR-023). */
export interface AutomaticOfferPayload {
  offerType: AutomaticOfferType;
  scope: AutomaticOfferScope;
  subjectId?: string;
  tutorProfileId?: string;
  classroomId?: string;
  enabled: boolean;
  minCount: number;
  basisPoints: number;
  /** Required for a top-up bonus, in minor units. */
  minAmountMinor?: number;
  label: string;
  effectiveFrom: string;
  reason: string;
}

export interface OfferCombinationPayload {
  mode: OfferCombinationMode;
  capBasisPoints: number;
  effectiveFrom: string;
  reason: string;
}

export interface TaxRateRowVM extends EffectiveRowVM {
  currency: string;
  /** Basis points; zero means no tax from this date. */
  basisPoints: number;
  inclusive: boolean;
  label: string;
  /** Who set the rate: staff, or Stripe Tax on the organization's account (ADR-009). */
  source: 'manual' | 'stripe';
}

/** Staff ask Stripe Tax for the organization's rate (ADR-009). */
export interface StripeTaxSyncPayload {
  currency: string;
  effectiveFrom: string;
  /** Whether lesson prices already include the tax. */
  inclusive: boolean;
  reason: string;
}

export interface StripeTaxSyncResultVM {
  /** False when the rate in effect on that date already matches Stripe's. */
  published: boolean;
  settingId: string | null;
  basisPoints: number;
  inclusive: boolean;
  label: string;
  calculationId: string;
  effectiveFrom: string;
}

export interface ReceiptIdentityRowVM extends EffectiveRowVM {
  legalName: string;
  address: string;
  taxId: string | null;
  supportEmail: string;
  logoUrl: string | null;
}

/**
 * What stops families booking a subject: `billing_rules` and `academy_margin` are
 * organization-wide; `tutor` needs an active tutor who teaches it with one-to-one
 * availability.
 */
export type SubjectSetupGap =
  | 'billing_rules'
  | 'academy_margin'
  | 'default_rate'
  | 'class_offering'
  /** No default meeting provider under Settings → Classrooms. */
  | 'meeting_provider'
  | 'tutor';

export interface BillingSettingsOverviewVM {
  today: string;
  /** Currency of the settings in effect today, or null before any are published. */
  currency: string | null;
  /** Active subjects; `missing` is empty once families can book it. */
  subjects: Array<{ id: string; name: string; missing: SubjectSetupGap[] }>;
  families: Array<{ id: string; name: string }>;
  settings: BillingSettingsRowVM[];
  offerings: ClassOfferingRowVM[];
  pricingDefaults: PricingDefaultRowVM[];
  rateBounds: RateBoundsRowVM[];
  discounts: DiscountRowVM[];
  /** Tutors who teach here, for scoping automatic offers. */
  tutors?: Array<{ id: string; name: string }>;
  /** Classrooms booked through tutoring, for scoping automatic offers. */
  classrooms?: Array<{ id: string; name: string }>;
  automaticOffers?: AutomaticOfferRowVM[];
  offerCombinations?: OfferCombinationRowVM[];
  taxRates: TaxRateRowVM[];
  /** ADR-035 phase 3: currencies families may pay in; absent until billing has a currency. */
  familyCurrencies?: FamilyCurrenciesVM;
  receiptIdentities: ReceiptIdentityRowVM[];
  receiptDefaults: {
    legalName: string;
    address: string | null;
    supportEmail: string | null;
  } | null;
}

/** Issuer details and tax shown on a billing document or receipt (REQ-013, REQ-017). */
export interface BillingDocumentIssuerVM {
  legalName: string;
  address: string;
  taxId: string | null;
  supportEmail: string;
  logoUrl: string | null;
}
