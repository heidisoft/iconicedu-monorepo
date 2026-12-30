/**
 * Staff lesson changes (TASK-014, TASK-015) and effective-dated classroom
 * changes (TASK-016). Dates are billing-timezone calendar dates (YYYY-MM-DD);
 * instants are ISO strings; amounts are integer minor units.
 */

export const LESSON_CANCELLED_BY = ['family', 'tutor'] as const;
export type LessonCancelledBy = (typeof LESSON_CANCELLED_BY)[number];

export type LessonCancellationKind = 'family_on_time' | 'family_late' | 'tutor';

export const ATTENDANCE_CORRECTIONS = [
  'completed',
  'no_show',
  'tutor_absent',
  'did_not_happen',
] as const;
export type AttendanceCorrection = (typeof ATTENDANCE_CORRECTIONS)[number];

/** What staff say happened at one finished session (`POST /booking/:orgId/admin/attendance`). */
export interface RecordSessionAttendancePayload {
  scheduleId: string;
  /** The session's original start. */
  occurrenceKey: string;
  outcome: AttendanceCorrection;
  /** In a group class whose lesson took place: the students who missed it. */
  absentEnrollmentIds?: string[];
  /** Minutes taught, when the lesson took place; the whole lesson when left out. */
  verifiedMinutes?: number;
  /** Needed for anything but a full lesson everybody attended. */
  reason?: string;
}

export interface RecordSessionAttendanceResultVM {
  /** Only the session was confirmed, so staff can undo it for a minute. */
  undoable: boolean;
  /** Saved for an approver to decide; the family isn't charged until they do. */
  waitingForBilling: boolean;
  /** Set when a decision was recorded: whoever made it can undo it for a minute. */
  undoId: string | null;
}

export interface UndoSessionAttendancePayload {
  /** `undoId` of the decision. */
  decisionId: string;
}

/** A student whose family is billed for a class. */
export interface SessionBilledStudentVM {
  enrollmentId: string;
  learnerName: string;
  billingStartDate: string;
  /** Whether the family is charged when the student doesn't attend. */
  noShowBillable: boolean;
}

/** Staff's latest billing decision on one student's lesson. */
export interface SessionAttendanceDecisionVM {
  enrollmentId: string;
  scheduleId: string;
  occurrenceKey: string;
  decision:
    | 'delivered'
    | 'student_absent'
    | 'teacher_absent'
    | 'did_not_happen'
    | 'not_billable';
  verifiedMinutes: number | null;
  reason: string;
  recordedAt: string;
}

/** What attendance staff said happened, while it waits for approval (ADR-044). */
export interface SessionAttendanceProposalVM {
  scheduleId: string;
  occurrenceKey: string;
  outcome: AttendanceCorrection;
  absentEnrollmentIds: string[];
  /** Minutes taught when the lesson ran short; null for the whole lesson. */
  verifiedMinutes: number | null;
  reason: string;
  recordedByName: string | null;
  recordedAt: string;
}

/** Who is billed for the finished sessions, and what staff decided about them. */
export interface SessionAttendanceBillingVM {
  studentsBySchedule: Record<string, SessionBilledStudentVM[]>;
  decisions: SessionAttendanceDecisionVM[];
  /** Only those still waiting for a decision. */
  proposals: SessionAttendanceProposalVM[];
  /** Whether the caller decides charges, or hands absences and short lessons over. */
  canDecide: boolean;
}

export interface CancelLessonPayload {
  occurrenceKey: string;
  cancelledBy: LessonCancelledBy;
  reason: string;
  operationKey: string;
  /** Whether staff were told the family is charged; refused when it no longer holds. */
  expectedBillable?: boolean;
}

/**
 * One calendar session as staff change it, from a session tile or the calendar
 * (`GET /booking/:orgId/admin/sessions/:scheduleId`).
 */
export interface StaffSessionVM {
  scheduleId: string;
  /** The session's original start: it identifies the session even after a move. */
  occurrenceKey: string;
  title: string;
  startAt: string;
  endAt: string;
  /** When the session would end at its original time; differs from `endAt` once moved. */
  originalEndAt: string;
  timezone: string;
  classroomId: string | null;
  recurring: boolean;
  /** Weekly on one day: "this and following" and "all" edits are possible. */
  simpleWeekly: boolean;
  /** Set for a booked lesson: cancelling it must say who cancelled. */
  booking: StaffSessionBookingVM | null;
}

export interface StaffSessionBookingVM {
  enrollmentId: string;
  /** Another student is in the class, so cancelling is for all of them (ADR-042 §4). */
  group?: boolean;
  /** Cancelling a booked lesson also needs `billing.operate`. */
  canCancel: boolean;
  /** What happens if the family cancelled; null when the viewer can't cancel it. */
  familyCancellation: { billable: boolean; coveredByAllowance: boolean } | null;
}

export interface CorrectAttendancePayload {
  occurrenceKey: string;
  correction: AttendanceCorrection;
  /** For `completed` when the lesson ran short. */
  verifiedMinutes?: number;
  reason: string;
}

export interface ScheduleMakeUpPayload {
  occurrenceKey: string;
  startAt: string;
  endAt: string;
  reason: string;
  operationKey: string;
}

export interface FamilySkipPreviewVM {
  cutoffAt: string;
  cancellation: LessonCancellationKind;
  billable: boolean;
  /** True when this month's late-cancel allowance covers it: no charge (#370). */
  coveredByAllowance: boolean;
  /** Last date to take the make-up; null when the skip earns none. */
  makeUpBy: string | null;
  estimatedCreditReturnMinor: number;
  currency: string;
  /** The tutor moved this lesson: free to cancel until it starts. */
  freeAfterTutorMove?: boolean;
  /**
   * ADR-024: cancelling takes the child below this month's monthly-lessons
   * saving. Absent when it does not.
   */
  monthlyOffer?: {
    label: string;
    basisPoints: number;
    minCount: number;
    /** Lessons this month if the family cancels. */
    expectedAfter: number;
  };
}

export interface ConfirmFamilySkipPayload {
  occurrenceKey: string;
  operationKey: string;
  expectedBillable: boolean;
  /** Whether the family was told this uses a free late cancellation; refused when it no longer holds. */
  expectedUsesAllowance?: boolean;
  /** Why, in the family's words (ADR-041). Everyone in the classroom sees it on the session. */
  reason?: string;
}

/** Longest reason a family or tutor can give for a lesson change. */
export const LESSON_REASON_MAX = 500;

/** The introductory offer's "not a fit" guarantee for one classroom (ADR-017). */
export interface IntroductoryGuaranteeVM {
  available: boolean;
  /** Open until the first paid lesson starts; null when none is scheduled. */
  availableUntil: string | null;
  /** Unused paid credit for this class that would be requested back. */
  refundMinor: number;
  currency: string;
}

export interface IntroductoryGuaranteeResultVM {
  refundMinor: number;
  currency: string;
  /** False when nothing was paid, or the credit was kept because the request failed. */
  refundRequested: boolean;
}

/** Family wording of the guarantee, shared by web and mobile. */
export const INTRODUCTORY_GUARANTEE_COPY = {
  question: 'Not the right fit?',
  intro:
    'You can stop before the first paid lesson. You won’t be charged for the free lesson.',
  action: 'End this class',
  confirm: 'Yes, end this class',
  keep: 'Keep this class',
  /** `refund` is the formatted amount, or null when nothing was paid. */
  consequence: (refund: string | null) =>
    refund
      ? `This ends the weekly class and asks the academy to refund ${refund}. Credit for your other classes is not affected.`
      : 'This ends the weekly class. There is nothing to pay.',
  done: (refund: string | null, refundRequested: boolean) =>
    !refund
      ? 'This class has ended. There is nothing to pay.'
      : refundRequested
        ? `This class has ended. Your ${refund} refund request was sent to the academy.`
        : `This class has ended. ${refund} is in your credit; you can request a refund from Billing.`,
} as const;

export interface FamilyUpcomingLessonVM {
  occurrenceKey: string;
  startAt: string;
  endAt: string;
}

/** A cancelled lesson the family can still rebook at no extra cost (#370). */
export interface FamilyMakeUpVM extends FamilyUpcomingLessonVM {
  /** Last date the make-up can be taught (YYYY-MM-DD, billing timezone). */
  makeUpBy: string;
}

/** Family wording of the late-cancel allowance, shared by web and mobile. `by` is a formatted date. */
export const LATE_CANCEL_ALLOWANCE_COPY = {
  preview: (by: string | null) =>
    by
      ? `It’s a late cancellation, but this one is on us. You won’t be charged, and you can pick a make-up time until ${by}.`
      : 'It’s a late cancellation, but this one is on us. You won’t be charged.',
  available: (lesson: string, by: string) =>
    `Make-up for ${lesson}: choose a time until ${by}. If you don’t, nothing is charged.`,
  terms: (perMonth: number) =>
    `Life happens: ${perMonth === 1 ? 'one late cancellation' : `${perMonth} late cancellations`} per class each month ${perMonth === 1 ? 'is' : 'are'} not charged.`,
  /** Booking terms when the tutor's late moves count. */
  moveTerms: 'Moving a lesson after the cutoff counts as a late cancellation.',
  moveUses:
    'It’s a late change, so this move uses one of this month’s free late cancellations. You won’t be charged extra.',
  moveRefused:
    'It’s too late to move this lesson, and this month’s free late cancellations are used. You can keep it or skip it.',
} as const;

/** A calendar date (YYYY-MM-DD) as families read it, without timezone shifts. */
export function formatCalendarDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export interface ConfirmFamilyReschedulePayload {
  occurrenceKey: string;
  startAt: string;
  operationKey: string;
  /** What the family was told; the move is refused when it no longer holds. Absent means false. */
  expectedUsesAllowance?: boolean;
}

/** What moving one lesson means for the family, before they pick a time (ADR-020). */
export interface FamilyMovePreviewVM {
  /** False when the move is late, counts, and the month's allowance is used. */
  allowed: boolean;
  /** True when the move uses one of the month's free late cancellations. */
  usesAllowance: boolean;
  cutoffAt: string;
}

/** Who is changing a booked lesson: the paying family or the class's tutor. */
export type LessonChangeRole = 'family' | 'tutor';

/**
 * One upcoming lesson of a booked classroom that the signed-in person may change
 * (`GET /booking/:orgId/my-lessons`). It is changed in one place, the classroom's
 * Sessions tab; other screens link there (ADR-041).
 */
export interface MyLessonVM {
  role: LessonChangeRole;
  enrollmentId: string;
  /** The billing family; family actions are scoped to it. */
  familyId: string;
  classroomId: string;
  /** The classroom's main conversation, to open its Sessions tab; null when it has none. */
  classroomChannelId: string | null;
  classroomTitle: string | null;
  learnerName: string | null;
  tutorName: string | null;
  subject: string | null;
  /** The classroom schedule the lesson belongs to, as the calendar shows it. */
  scheduleId: string;
  /** The lesson's original start: it identifies the lesson even after a move. */
  occurrenceKey: string;
  startAt: string;
  endAt: string;
  /** True when the lesson was moved from its weekly time. */
  moved: boolean;
  /** A lesson moves once, and once more by the family when the tutor moved it. */
  canReschedule: boolean;
  canCancel: boolean;
  /** It is where the tutor moved it: the family may pick another time once, or cancel free until it starts. */
  freeAfterTutorMove?: boolean;
  /**
   * Changes the academy makes instead of this person: a tutor option that is off
   * (ADR-032), lesson changes switched off for their role, or a group class (ADR-042).
   * Screens leave them out instead of offering something the API refuses.
   */
  academyHandles?: Array<'move' | 'cancel'>;
}

export interface MyLessonsVM {
  lessons: MyLessonVM[];
  /** The window searched: today until this instant. */
  until: string;
}

/** A tutor cancelling one lesson: never charged to the family (TASK-014). */
export interface TutorCancelLessonPayload {
  occurrenceKey: string;
  reason: string;
  operationKey: string;
}

/** A tutor moving one lesson: to a time from `reschedule-options`, or another they picked. */
export interface TutorRescheduleLessonPayload {
  occurrenceKey: string;
  startAt: string;
  reason: string;
  operationKey: string;
  /** What the tutor was told; the move is refused when it no longer holds. Absent means false. */
  expectedOutsideAvailability?: boolean;
}

/** Whether the tutor can move a lesson to a time they picked (`reschedule-check`). */
export interface TutorRescheduleCheckVM {
  startAt: string;
  endAt: string;
  /** Why the time can't be used; null when it can. */
  refusal: string | null;
  /** Outside the tutor's weekly hours: allowed once the tutor was told. */
  outsideAvailability: boolean;
}

/** Wording for lesson changes, shared by web and mobile. */
export const LESSON_CHANGE_COPY = {
  /** A family cancelling may say why; the session shows it to the classroom (ADR-041). */
  familyReasonPlaceholder: 'For example: we’re away that week',
  familyReasonNote: 'Everyone in this classroom can see it.',
  /** Where lessons change, from every other screen (ADR-041). */
  changeInClassroom: 'Change in classroom',
  /** A tutor whose academy handles some changes to their lessons (ADR-032). */
  academyHandles: (mayMove: boolean, mayCancel: boolean) =>
    !mayMove && !mayCancel
      ? 'Your academy moves and cancels these lessons. Message them to change one.'
      : !mayMove
        ? 'Your academy moves these lessons. Message them to change the time.'
        : 'Your academy cancels these lessons. Message them to cancel one.',
  /** Why one family or tutor can't change a group lesson themselves (ADR-042 §4). */
  groupClass:
    'This lesson is for a group, so your academy changes it. Message them to ask.',
  /** Staff cancelling a lesson of a group class. */
  staffGroupCancelled:
    'This cancels the lesson for every student in the class. No family is charged, and any credit set aside for it goes back to them.',
  staffGroupFamilyCancel:
    'This lesson is for a group, so cancelling it ends it for every student. If one student can’t come, leave the lesson on and record them as absent.',
  tutorCancelTerms:
    'The family isn’t charged for a lesson you cancel, and any credit set aside for it goes back to them. Everyone in the classroom is told.',
  tutorMoveTerms:
    'These times are in your weekly hours and free for you and the student. Everyone in the classroom is told about the new time.',
  tutorNoTimes:
    'There are no free times in your weekly hours to move this lesson to. You can pick another time, keep it or cancel it.',
  tutorOutsideHours: 'This is outside your weekly hours. You can still use it.',
  /** Shown to the tutor with the new time, whatever its hours. */
  tutorFamilyChoice:
    'If it doesn’t suit the family, they can pick another time once or cancel free until the lesson starts.',
  /** `canPick` is false when the class is paused. */
  familyTutorMoved: (canPick: boolean) =>
    canPick
      ? 'Your tutor moved this lesson. If the new time doesn’t suit you, pick another time or cancel free until it starts.'
      : 'Your tutor moved this lesson. If the new time doesn’t suit you, cancel free until it starts.',
  familyFreeAfterMove:
    'Your tutor moved this lesson, so you can cancel it free until it starts.',
  familyRepickTerms:
    'Choose a time your tutor is free. You can do this once, and the usual cancellation terms apply to the new time.',
  familyMoveTerms:
    'Choose a time your tutor is free. Everyone in the classroom is told about the new time.',
  /** Staff cancelling a booked lesson: what each answer to "Who cancelled?" means. */
  staffTutorCancelled:
    'The family isn’t charged, and any credit set aside for this lesson goes back to them.',
  staffFamilyCancelled: (family: { billable: boolean; coveredByAllowance: boolean }) =>
    family.billable
      ? 'It’s a late cancellation, so the family is still charged for this lesson.'
      : family.coveredByAllowance
        ? 'It’s a late cancellation, but it uses one of the family’s free ones this month. They aren’t charged.'
        : 'The family isn’t charged, and any credit set aside for this lesson goes back to them.',
  staffCannotCancel:
    'This is a booked lesson, so cancelling it affects the family’s billing. Ask someone who can manage billing to cancel it.',
  staffBookedSeries:
    'This is a booked class, so only single lessons change here. To change its weekly time, pause it or end it, edit the classroom and use Class changes on its Billing tab, which also moves the family’s lesson credit.',
  editorBookedClass:
    'This is a booked class, so its schedule can’t change here. Nothing was saved. To move or cancel one lesson, use the calendar. To change the weekly time, pause it or end it, use Class changes on the Billing tab, which also moves the family’s lesson credit.',
  noTimes:
    'There are no free times to move this lesson to. You can keep it or cancel it.',
  movedOnce: 'This lesson has already been moved once.',
} as const;

export interface LessonChangeResultVM {
  /** Credit returned by the settled skip, when available. */
  creditReturnedMinor?: number;
  changeId: string;
  enrollmentId: string;
  occurrenceKey: string;
  kind: 'cancellation' | 'makeup' | 'attendance';
  cancellation: LessonCancellationKind | null;
  /** Whether the family is charged under the snapshotted policy. */
  billable: boolean | null;
  /** The cutoff the cancellation was judged against. */
  cutoffAt: string | null;
  replacementStartAt: string | null;
  /** Lesson credit put back on the lesson when a make-up replaced a released one. */
  reservedAgainMinor: number;
  /** The lesson's billing status after the change, when it was evaluated. */
  billingStatus: string | null;
}

export const ENROLLMENT_CHANGE_KINDS = [
  'tutor',
  'time',
  'subject',
  'pause',
  'resume',
  'withdrawal',
  'billing_family',
] as const;
/**
 * ADR-035: `billing_currency` is recorded only when staff move the family to
 * another billing currency; it is not offered as a classroom change.
 * ADR-043: `grade` is recorded from the list of students whose grade changed.
 */
export type EnrollmentChangeKind =
  | (typeof ENROLLMENT_CHANGE_KINDS)[number]
  | 'billing_currency'
  | 'grade';

export interface EnrollmentChangeInput {
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  tutorProfileId?: string;
  subjectId?: string;
  billingFamilyId?: string;
  /** Tutor or subject change: use the new rate instead of the classroom's (REQ-019). */
  applyNewRate?: boolean;
  /** Time change: the first new lesson's start and end. */
  newStartAt?: string;
  newEndAt?: string;
  /** Pause: the first lesson date back. */
  resumeOn?: string;
  /** Withdrawal: refund unused credit, or keep it for other classrooms. */
  creditChoice?: 'refund' | 'keep';
  /** Billing currency change (ADR-035): the family's new currency. */
  currency?: string;
  /** Grade change (ADR-043): the student's new grade. */
  gradeId?: string;
  /**
   * Tutor change (ADR-043 §6): stop paying the amount set for this class, which was agreed
   * with the tutor who is leaving, so the new tutor's own rate applies.
   */
  endClassPay?: boolean;
}

export interface ApplyEnrollmentChangePayload extends EnrollmentChangeInput {
  reason: string;
  operationKey: string;
}

export interface EnrollmentChangeLessonVM {
  occurrenceKey: string;
  startAt: string;
  /** The lesson after the change; null when it is cancelled or released. */
  newStartAt: string | null;
  currentPriceMinor: number | null;
  newPriceMinor: number | null;
  reservedMinor: number;
}

export type EnrollmentChangeRefusal =
  | 'effective_date_past'
  | 'classroom_not_active'
  | 'no_change'
  | 'missing_detail'
  | 'schedule_conflict'
  | 'no_lessons_affected'
  | 'not_paused'
  | 'no_rate';

export interface EnrollmentChangePreviewVM {
  enrollmentId: string;
  classroomTitle: string | null;
  currency: string;
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  /** Billing currency change: the currency of `newPriceMinor` (ADR-035). */
  newCurrency?: string;
  /** Tutor change: what the class pays its tutor now, when it isn't their usual rate. */
  classPay?: { amountMinor: number; currency: string } | null;
  /** ADR-043 §5: the family's hourly price from the date, when the change applies new rates. */
  agreedHourlyMinor?: number | null;
  lessons: EnrollmentChangeLessonVM[];
  /** Credit returned to the family's available credit (no Stripe refund). */
  releasedCreditMinor: number;
  /** Unused credit a withdrawal can refund. */
  refundableCreditMinor: number;
  /** When the weekly slot is freed for other families; null when it is kept. */
  slotReleasedOn: string | null;
  conflicts: Array<{ startAt: string; endAt: string }>;
  /** A new tutor, time or subject for a group class: how many students it changes (ADR-042 §4). */
  students?: number;
  refusal: EnrollmentChangeRefusal | null;
  history: EnrollmentChangeHistoryVM[];
}

export interface EnrollmentChangeHistoryVM {
  changeId: string;
  kind: EnrollmentChangeKind;
  effectiveFrom: string;
  reason: string;
  releasedCreditMinor: number;
  createdAt: string;
}

export interface EnrollmentChangeResultVM {
  changeId: string;
  preview: EnrollmentChangePreviewVM;
  refundRequestId: string | null;
}

/** TASK-015: lesson changes billing has not finished applying. */
export interface LessonAdjustmentsVM {
  /** Billed on an issued bill; the correction goes on the family's next bill. */
  pending: Array<{
    enrollmentId: string;
    occurrenceKey: string;
    documentId: string;
    documentNumber: number | null;
    billedMinor: number;
    currentMinor: number;
    currency: string;
  }>;
  /** Lessons billing could not post; retried every 15 minutes. */
  failed: Array<{
    enrollmentId: string;
    occurrenceKey: string;
    attempts: number;
    lastError: string | null;
  }>;
}

/** ADR-025: times a family can book a one-off extra lesson on a weekly class. */
export interface ExtraLessonOptionsVM {
  /** Why no lesson can be booked; null when `options` lists times. */
  unavailable: 'not_active' | 'no_tutor_hours' | 'paused' | 'group_class' | null;
  durationMinutes: number;
  currency: string;
  paymentOption: 'lesson_credit' | 'pay_after';
  options: Array<{ startAt: string; endAt: string }>;
  /** The child's monthly-lessons saving this month, when one is on (ADR-024). */
  monthlyOffer?: {
    label: string;
    basisPoints: number;
    minCount: number;
    /** Lessons this month before the extra one. */
    expected: number;
  };
}

export interface BookExtraLessonPayload {
  startAt: string;
  operationKey: string;
}

/** Staff booking an extra lesson for a family: the reason goes in the audit log. */
export interface StaffBookExtraLessonPayload extends BookExtraLessonPayload {
  reason: string;
}

export interface ExtraLessonResultVM {
  extraLessonId: string;
  startAt: string;
  endAt: string;
  paymentOption: 'lesson_credit' | 'pay_after';
  /** Credit reserved for it now. */
  reservedMinor: number;
  /** Lesson credit without enough credit: the price a top-up will ask for. */
  toPayMinor: number;
  currency: string;
}

/** A booked class whose student has moved to a grade with another price (ADR-043 §5). */
export interface StudentGradeChangeVM {
  enrollmentId: string;
  classroomId: string;
  classroomTitle: string | null;
  learnerName: string | null;
  tutorName: string | null;
  /** The grade the class is priced for; null when it was never recorded. */
  previousGradeId: string | null;
  gradeId: string;
  currency: string;
  /** Per hour, in `currency`; null when it can't be priced. */
  currentHourlyMinor: number | null;
  /** What the new grade usually costs per hour; null when it can't be priced. */
  usualHourlyMinor: number | null;
  /** The class has its own price, which stays until staff change it in the class. */
  hasClassPrice: boolean;
}

export type GradeChangeChoice = 'new' | 'keep';

export interface AcceptGradeChangesPayload {
  items: Array<{ enrollmentId: string; gradeId: string; choice: GradeChangeChoice }>;
  operationKey: string;
}

export interface AcceptGradeChangesResultVM {
  /** The earliest and latest dates new prices start, YYYY-MM-DD; null when all were kept. */
  startsFrom: string | null;
  startsBy: string | null;
  changed: number;
  failed: Array<{ enrollmentId: string; message: string }>;
}
