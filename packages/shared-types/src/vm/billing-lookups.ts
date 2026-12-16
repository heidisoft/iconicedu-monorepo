/**
 * Names behind the IDs staff billing forms ask for, so each one can be a select
 * instead of a pasted UUID. `GET /billing/:orgId/lookups` (billing permission).
 */
export interface BillingLookupOption {
  id: string;
  name: string;
}

export interface BillingLookupFamily extends BillingLookupOption {
  /** Guardians linked to the family, by account id (the paying guardian). */
  guardians: BillingLookupOption[];
  /** Learners linked to the family, by child profile id. */
  learners: BillingLookupOption[];
  /** A guardian's saved timezone; null when none has one. */
  timezone: string | null;
}

export interface BillingLookupsVM {
  subjects: BillingLookupOption[];
  families: BillingLookupFamily[];
  /** Tutors by educator profile id. */
  tutors: BillingLookupOption[];
  /** Classrooms (learning spaces) by id. */
  classrooms: BillingLookupOption[];
  /** Enrollments not withdrawn, named "Classroom · Learner · Subject", with their family. */
  enrollments: Array<BillingLookupOption & { familyId: string }>;
}
