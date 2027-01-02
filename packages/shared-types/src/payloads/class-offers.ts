/**
 * ADR-032 §7: a tutor offers a new weekly class to a family they already teach, for a
 * brother or sister. The tutor's weekly time is held while the family answers. The
 * family chooses a child, or adds one, and the offer becomes an ordinary booking hold
 * that they check out like any other booking. Tutors never create children.
 */
import type { WeekdayVM } from '../vm/class-schedule';

export const CLASS_OFFER_STATUSES = [
  'awaiting_staff',
  'awaiting_family',
  // The family chose a child: a booking hold is waiting for checkout.
  'chosen',
  'booked',
  'declined',
  'expired',
  'withdrawn',
] as const;
export type ClassOfferStatus = (typeof CLASS_OFFER_STATUSES)[number];

/** The offer still holds the tutor's time and can be answered or withdrawn. */
export const WAITING_CLASS_OFFER_STATUSES: readonly ClassOfferStatus[] = [
  'awaiting_staff',
  'awaiting_family',
];

export const CLASS_OFFER_NOTE_MAX = 500;
export const CLASS_OFFER_NAME_HINT_MAX = 60;

export interface ClassOfferVM {
  offerId: string;
  status: ClassOfferStatus;
  subjectId: string;
  subjectName: string | null;
  gradeId: string;
  gradeLabel: string | null;
  tutorName: string | null;
  /** The first lesson offered, ISO. */
  firstLessonAt: string;
  durationMinutes: number;
  /** The weekly time, in `recurrenceTimezone` (the tutor's). */
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  recurrenceTimezone: string;
  /** Weekly lessons held for the family. */
  lessonCount: number;
  /** A first name the tutor was given ("for Maya"), shown to the family only as a hint. */
  childNameHint: string | null;
  note: string | null;
  /** ISO times. */
  createdAt: string;
  expiresAt: string;
  declineReason: string | null;
  /** The child the family chose, once they have. */
  learnerName: string | null;
  /** The booking the offer became, once the family chose a child. */
  holdId: string | null;
}

/** For the tutor: which family, by the learners they teach there. */
export interface TutorClassOfferVM extends ClassOfferVM {
  familyLabel: string;
}

/** A family the tutor teaches now, named by the learners the tutor teaches. */
export interface ClassOfferFamilyVM {
  familyId: string;
  /** "Ana’s family". The tutor never sees the family's other children. */
  label: string;
  /** Has a waiting offer from this tutor already (one at a time). */
  hasWaitingOffer: boolean;
}

export interface ClassOfferSubjectVM {
  subjectId: string;
  name: string;
  /** The academy has turned on `offer_classes` for this tutor in this subject. */
  allowed: boolean;
}

export interface ClassOfferGradeVM {
  gradeId: string;
  label: string;
}

/** Teaching → New class: who, what and the offers so far. */
export interface TutorClassOffersVM {
  families: ClassOfferFamilyVM[];
  subjects: ClassOfferSubjectVM[];
  /** Grades the tutor teaches. */
  grades: ClassOfferGradeVM[];
  timezone: string;
  offers: TutorClassOfferVM[];
}

export interface ClassOfferTimesQuery {
  familyId: string;
  subjectId: string;
  gradeId: string;
  /** First day of the week to show (YYYY-MM-DD), in the tutor's time zone. */
  weekStart: string;
}

export interface ClassOfferTimeVM {
  firstLessonAt: string;
  endAt: string;
  recurrenceWeekday: WeekdayVM;
  recurrenceLocalTime: string;
  /** Weekly lessons up to the booking horizon. */
  lessonCount: number;
}

export interface ClassOfferTimesVM {
  unavailable: 'not_allowed' | 'not_offered' | 'no_tutor_hours' | null;
  durationMinutes: number;
  timezone: string;
  times: ClassOfferTimeVM[];
}

export interface CreateClassOfferPayload {
  familyId: string;
  subjectId: string;
  gradeId: string;
  firstLessonAt: string;
  childNameHint?: string | null;
  note?: string | null;
  operationKey: string;
}

/** A child in the family the offer can be for. */
export interface ClassOfferChildVM {
  learnerProfileId: string;
  displayName: string;
  gradeLabel: string | null;
  /** Why this child can't take it, or null when they can. */
  unavailable: 'has_class' | 'grade_required' | null;
}

export interface FamilyClassOfferVM extends ClassOfferVM {
  familyId: string;
  /** Staff decide nothing more: the family can answer. */
  canAnswer: boolean;
  children: ClassOfferChildVM[];
}

export interface FamilyClassOffersVM {
  offers: FamilyClassOfferVM[];
}

export interface ChooseClassOfferChildPayload {
  learnerProfileId: string;
}

/** The booking hold the offer became; the family checks it out in Book a class. */
export interface ChooseClassOfferChildResultVM {
  offer: FamilyClassOfferVM;
  holdId: string;
}

export interface DeclineClassOfferPayload {
  reason?: string | null;
}

export interface StaffClassOfferVM extends ClassOfferVM {
  familyId: string;
  familyName: string | null;
}

export interface StaffClassOffersVM {
  offers: StaffClassOfferVM[];
  canReview: boolean;
}

export const CLASS_OFFER_COPY = {
  status: {
    awaiting_staff: 'Waiting for the academy',
    awaiting_family: 'Waiting for the family',
    chosen: 'Family is booking',
    booked: 'Booked',
    declined: 'Declined',
    expired: 'Expired',
    withdrawn: 'Withdrawn',
  } satisfies Record<ClassOfferStatus, string>,
  notAllowed:
    'Your academy hasn’t turned on new class offers for this subject. Ask them if you’d like to offer one.',
  heldNote:
    'The weekly time is held for this family until they answer or the offer expires.',
  familyIntro:
    'Choose which child this class is for, or add them if they aren’t on the app yet. You’ll see the price before you pay.',
  hasClass: 'Already has a class with this tutor in this subject',
  gradeRequired: 'Add their grade first',
} as const;
