/**
 * ADR-032 §3: a tutor proposes extra lessons on a weekly class; the family accepts all,
 * some or none, and pays first when the class's payment option asks for it. Accepted
 * times become ADR-025 extra lessons booked by the tutor.
 */
import type { CheckoutStartVM, CheckoutUi } from '../vm/payment-providers';
import type { ExtraLessonsSettings } from './tutor-options';

export const LESSON_PROPOSAL_STATUSES = [
  'awaiting_staff',
  'awaiting_family',
  'awaiting_payment',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
] as const;
export type LessonProposalStatus = (typeof LESSON_PROPOSAL_STATUSES)[number];

export const WAITING_PROPOSAL_STATUSES: readonly LessonProposalStatus[] = [
  'awaiting_staff',
  'awaiting_family',
  'awaiting_payment',
];

export type LessonProposalTimeStatus = 'proposed' | 'chosen' | 'booked' | 'released';

export const LESSON_PROPOSAL_NOTE_MAX = 500;

export interface LessonProposalTimeVM {
  timeId: string;
  startAt: string;
  endAt: string;
  status: LessonProposalTimeStatus;
  /** What the family pays for it; null where the reader may not see prices (tutors). */
  priceMinor: number | null;
}

export interface LessonProposalVM {
  proposalId: string;
  enrollmentId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  learnerName: string | null;
  tutorName: string | null;
  status: LessonProposalStatus;
  note: string | null;
  paymentOption: 'lesson_credit' | 'pay_after';
  currency: string;
  /** ISO times. */
  createdAt: string;
  expiresAt: string;
  declineReason: string | null;
  times: LessonProposalTimeVM[];
}

/** What a family sees before answering: the price, and what is paid today. */
export interface FamilyLessonProposalVM extends LessonProposalVM {
  /** Credit the family has now, toward the lessons. */
  creditAvailableMinor: number;
  /** Pay-after classes where the academy asks for payment on acceptance (DEC-03). */
  paysOnAcceptance: boolean;
  /** Staff decide nothing more: the family can answer. */
  canAnswer: boolean;
}

export interface FamilyLessonProposalsVM {
  proposals: FamilyLessonProposalVM[];
}

/** A weekly class the tutor teaches, and whether they may propose lessons on it. */
export interface TutorProposalClassroomVM {
  enrollmentId: string;
  classroomId: string | null;
  classroomTitle: string | null;
  learnerName: string | null;
  allowed: boolean;
}

export interface TutorLessonProposalsVM {
  classrooms: TutorProposalClassroomVM[];
  proposals: LessonProposalVM[];
}

/** Times a tutor can propose on one class. */
export interface LessonProposalOptionsVM {
  unavailable: 'not_allowed' | 'not_active' | 'no_tutor_hours' | 'paused' | null;
  durationMinutes: number;
  settings: ExtraLessonsSettings;
  options: Array<{
    startAt: string;
    endAt: string;
    /** Lessons already added or proposed for this learner in that week. */
    weekUsed: number;
  }>;
}

export interface CreateLessonProposalPayload {
  startAts: string[];
  note?: string | null;
  operationKey: string;
}

export interface AcceptLessonProposalPayload {
  /** The times the family wants; the rest are freed. */
  timeIds: string[];
  /** Where Stripe returns, when there is something to pay. */
  returnPath: string;
  ui?: CheckoutUi;
}

/** Accepted and booked, or waiting for the payment it opened. */
export type AcceptLessonProposalResultVM =
  | { outcome: 'booked'; proposal: FamilyLessonProposalVM }
  | {
      outcome: 'payment_required';
      proposal: FamilyLessonProposalVM;
      amountMinor: number;
      checkout: CheckoutStartVM;
    };

export interface DeclineLessonProposalPayload {
  reason?: string | null;
}

export interface StaffLessonProposalVM extends LessonProposalVM {
  familyId: string;
  familyName: string | null;
}

export interface StaffLessonProposalsVM {
  proposals: StaffLessonProposalVM[];
  canReview: boolean;
}

/** Total of the chosen times, and what credit leaves to pay today. */
export function lessonProposalToPay(input: {
  times: ReadonlyArray<{ priceMinor: number | null }>;
  creditAvailableMinor: number;
  paymentOption: 'lesson_credit' | 'pay_after';
  paysOnAcceptance: boolean;
}) {
  const totalMinor = input.times.reduce((sum, time) => sum + (time.priceMinor ?? 0), 0);
  const asksNow = input.paymentOption === 'lesson_credit' || input.paysOnAcceptance;
  return {
    totalMinor,
    todayMinor: asksNow
      ? Math.max(0, totalMinor - Math.max(0, input.creditAvailableMinor))
      : 0,
  };
}

export const LESSON_PROPOSAL_COPY = {
  status: {
    awaiting_staff: 'Waiting for the academy',
    awaiting_family: 'Waiting for the family',
    awaiting_payment: 'Waiting for payment',
    accepted: 'Accepted',
    declined: 'Declined',
    expired: 'Expired',
    withdrawn: 'Withdrawn',
  } satisfies Record<LessonProposalStatus, string>,
  notAllowed:
    'Your academy hasn’t turned on extra lessons for this class. Ask them if you’d like to propose some.',
  heldNote:
    'The times are held for this family until they answer or the proposal expires.',
  payAfterNote: 'Nothing to pay now: the lessons go on the month’s bill.',
  creditNote: 'Your credit covers these lessons; it’s set aside for them now.',
} as const;
