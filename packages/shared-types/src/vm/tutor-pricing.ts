import type { TutoringIntroductoryOffer } from './tutoring-booking';

export interface TutorRateVersionVM {
  amountMinor: number;
  effectiveFrom: string;
}

export interface TutorSubjectRateVM {
  subjectId: string;
  subject: string;
  defaultRate: TutorRateVersionVM | null;
  currentRate: TutorRateVersionVM | null;
  upcomingRate: TutorRateVersionVM | null;
  pendingRate: TutorRateVersionVM | null;
  bookingTerms: TutorBookingTermsVM | null;
  /** The subject's tutor-rate policy in force on the requested date. */
  rateBounds?: TutorRateBoundsVM | null;
}

export interface TutorBookingTermsVM {
  paymentOption: 'lesson_credit' | 'pay_after';
  trialEnabled: boolean;
  trialPriceMinor: number | null;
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
  subjectId: string | null;
  subject: string | null;
  /** False while the classroom awaits activation; its rate applies once it is in billing. */
  inBilling: boolean;
  academyRate: TutorRateVersionVM | null;
  currentRate: TutorRateVersionVM | null;
  upcomingRate: TutorRateVersionVM | null;
  pendingRate: TutorRateVersionVM | null;
}

export interface TutorPricingVM {
  currency: string;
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

export interface TutorPricingWithBoundsVM extends TutorPricingVM {
  bounds: TutorRateBoundsVM | null;
}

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

/** Present on a rate change whose start moved so the family gets its notice. */
export interface RateChangeMovedVM {
  effectiveFrom?: string;
  noticeDays?: number;
}
