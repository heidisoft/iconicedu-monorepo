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
