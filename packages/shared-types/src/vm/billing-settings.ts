/** Staff billing settings screen (TASK-027): what is in effect now and what is scheduled. */

export type PriceAdjustmentUnit = 'fixed' | 'percentage';

export const DISCOUNT_SCOPES = [
  'organization',
  'subject',
  'classroom',
  'family',
] as const;
export type DiscountScopeVM = (typeof DISCOUNT_SCOPES)[number];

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
  kind: 'subject_rate' | 'subject_margin' | 'organization_margin';
  subjectId: string | null;
  currency: string;
  amount: number;
  marginUnit: PriceAdjustmentUnit | null;
}

export interface RateBoundsRowVM extends EffectiveRowVM {
  subjectId?: string | null;
  currency: string;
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
  taxRates: TaxRateRowVM[];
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
