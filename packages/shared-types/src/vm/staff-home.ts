/**
 * The staff home page: the academy's size and the work waiting for staff. Both
 * follow the caller's permissions, so two people can see different lists.
 */
export type StaffHomeAttentionKind =
  /** Sessions a tutor or parent says did not go as planned, with nobody confirming them. */
  | 'disputed_sessions'
  /** Absences and short lessons attendance staff recorded, for billing staff to decide. */
  | 'attendance_to_decide'
  /** Sessions nobody confirmed in time, so nobody is charged or paid for them. */
  | 'unconfirmed_sessions'
  /** The billing exception queue. */
  | 'billing_exceptions'
  /** Tutor rates waiting for a decision. */
  | 'tutor_rates'
  /** Families whose dedicated lead is missing or can't act now (ADR-029). */
  | 'families_need_lead'
  /** People invited who have not activated their account. */
  | 'invited_people'
  /** Subjects families cannot book yet because some setup is missing. */
  | 'subjects_not_bookable';

export interface StaffHomeAttentionVM {
  kind: StaffHomeAttentionKind;
  /** Always above zero. */
  count: number;
}

export interface StaffHomeVM {
  /** Null when the caller may not view them, or they could not be counted. */
  activeClassrooms: number | null;
  people: { students: number; tutors: number } | null;
  /** In the order staff should look at them. */
  attention: StaffHomeAttentionVM[];
  /** True when a check failed, so an empty list does not mean nothing is waiting. */
  attentionIncomplete: boolean;
}
