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
}

export interface TutorPricingVM {
  currency: string;
  asOf: string;
  subjects: TutorSubjectRateVM[];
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
  currency: string;
  effectiveFrom: string;
  amountMinor: number;
  createdAt: string;
}
