import type {
  BillingNoticeVerbVM,
  InboxLeadingVM,
  NotificationDeliveryChannel,
} from '@iconicedu/shared-types';
import type { ActivityEventRow } from '@iconicedu/shared-types';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { resolveRecipientsForActivityEvent } from '@iconicedu/api/lib/activity-feed/projector/recipient-resolution';

/**
 * Family billing notices (TASK-025). A notice is written to the event outbox in
 * the same transaction as the billing change it reports, with the guardians who
 * may pay for the family as its recipients, and published here as one activity
 * per guardian in the Payments tab.
 *
 * `mandatory` notices carry money the family must know about (a bill, a receipt,
 * a failure, a refund). They always email, even when the guardian has muted
 * billing: preferences choose the extra channels, never whether the record
 * reaches them.
 */
type BillingNoticeSpec = {
  mandatory: boolean;
  tone: NonNullable<Extract<InboxLeadingVM, { kind: 'icon' }>['tone']>;
  importance: 'normal' | 'important' | 'urgent';
  headline: (notice: BillingNoticeCopyInput) => string;
  summary: (notice: BillingNoticeCopyInput) => string;
  action: string;
  /** The inbox icon; billing notices default to a card. */
  iconKey?: 'Star' | 'MessageSquareHeart' | 'CheckCircle2';
};

export type BillingNoticeCopyInput = {
  amount: string | null;
  /** The currency on its own, for notices about one. */
  currency: string | null;
  /** Classroom price changes (#369): the price until the change. */
  previousAmount: string | null;
  /** Nothing left to pay: credit covered it. */
  paidInFull: boolean;
  documentNumber: string | null;
  dueDate: string | null;
  familyName: string | null;
  /** Payment option switches (TASK-010). */
  toOption: string | null;
  effectiveFrom: string | null;
  classroomTitle: string | null;
  /** Classroom changes (TASK-016). */
  changeKind: string | null;
  /** How many open items a combined notice covers (TASK-017). */
  itemCount: number;
  /** The month a family statement covers, as a label ("December 2026"). */
  statementMonth: string | null;
  /** Card expiry reminders: the card's last four digits and MM/YYYY. */
  cardLast4: string | null;
  cardExpiry: string | null;
  /** Coming-up notice: the estimated pay-after total for the month that is ending. */
  estimate: string | null;
  /** Tutor earnings statement (TASK-031): YYYY-MM. */
  earningsMonth: string | null;
  /** Tutor rate requests. */
  tutorName: string | null;
  rateFor: string | null;
  needsReview: boolean;
  declineReason: string | null;
  /** A saving ending (ADR-024). */
  offerLabel: string | null;
  /** An extra lesson's time (ADR-025). */
  lessonAt: string | null;
  /** Who booked the extra lesson. */
  bookedBy: 'family' | 'staff' | null;
  /** Tutor cancellation terms, in words. */
  cancellationTerms: string | null;
  /** A tutor's proposal (ADR-032): how many lessons. */
  lessonCount: number | null;
  /** A tutor's new class offer (ADR-032 §7). */
  subjectName: string | null;
  learnerName: string | null;
  /** ADR-033: who a gift's card is from, and the start of a thank-you note. */
  fromName: string | null;
  notePreview: string | null;
  /** Month-end review: drafts waiting, and how many never send on their own. */
  billsToReview: number;
  billsFlagged: number;
};

const lessons = (n: BillingNoticeCopyInput) =>
  n.lessonCount === 1 ? '1 extra lesson' : `${n.lessonCount ?? 'Some'} extra lessons`;

const due = (notice: BillingNoticeCopyInput) =>
  notice.dueDate ? ` by ${notice.dueDate}` : '';
const amountOr = (notice: BillingNoticeCopyInput, fallback: string) =>
  notice.amount ?? fallback;
const bill = (notice: BillingNoticeCopyInput) =>
  notice.itemCount > 1
    ? `your ${notice.itemCount} open items`
    : notice.documentNumber
      ? `bill ${notice.documentNumber}`
      : 'your bill';

const CLASSROOM_CHANGE_COPY: Record<string, string> = {
  tutor: 'a new tutor teaches the class.',
  time: 'the weekly lesson moves to a new time.',
  subject: 'the class covers a new subject.',
  grade: 'lessons are priced for the student’s new grade.',
  pause: 'lessons are paused and no credit is used for them.',
  resume: 'lessons start again.',
  withdrawal: 'the class ends and no further lessons are charged.',
  billing_family: 'lessons are billed to another family account.',
  billing_currency:
    'lessons are billed in your new billing currency, at its prices. Credit set aside for them goes back to your balance in the old currency.',
};

export const BILLING_NOTICE_SPECS: Record<BillingNoticeVerbVM, BillingNoticeSpec> = {
  'billing.top_up.issued': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: (n) => `Top-up of ${amountOr(n, 'lessons')} is ready`,
    summary: (n) =>
      `We keep your scheduled lessons paid a month ahead. A top-up of ${amountOr(n, 'the amount shown')} covers the lessons your credit does not${due(n)}. More or fewer weekly classes change the next top-up.`,
    action: 'View bill',
  },
  'billing.top_up.not_needed': {
    mandatory: false,
    tone: 'success',
    importance: 'normal',
    headline: () => 'No top-up needed this month',
    summary: () =>
      'Your credit already covers next month’s scheduled lessons, so nothing is due.',
    action: 'View billing',
  },
  'billing.statement.ready': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    // TASK-023: one family statement a month across every learner and classroom.
    headline: (n) =>
      n.statementMonth
        ? `Your ${n.statementMonth} family statement is ready`
        : `Your ${bill(n)} is ready`,
    summary: (n) =>
      n.paidInFull
        ? 'Every classroom is covered. There is nothing to pay.'
        : `${amountOr(n, 'A balance')} is due${due(n)}. One payment covers every learner and classroom.`,
    action: 'Pay all due',
  },
  'billing.payment.due_soon': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) => `${amountOr(n, 'A payment')} is due soon`,
    summary: (n) => `Pay ${bill(n)}${due(n)} to keep lessons going.`,
    action: 'Pay all due',
  },
  'billing.payment.due_today': {
    mandatory: true,
    tone: 'warning',
    importance: 'important',
    headline: (n) => `${amountOr(n, 'A payment')} is due today`,
    summary: (n) => `Pay ${bill(n)} today to keep lessons going.`,
    action: 'Pay all due',
  },
  'billing.payment.past_due': {
    mandatory: true,
    tone: 'danger',
    importance: 'urgent',
    headline: (n) => `${amountOr(n, 'A payment')} is past due`,
    summary: (n) =>
      `${n.dueDate ? `It was due on ${n.dueDate}.` : 'It is past due.'} Pay all due to keep lessons going; staff may pause a classroom after the grace period.`,
    action: 'Pay all due',
  },
  'billing.payment.received': {
    mandatory: true,
    tone: 'success',
    importance: 'normal',
    headline: (n) => `Payment of ${amountOr(n, 'your bill')} received`,
    summary: () => 'Thank you. Your receipt is in Billing.',
    action: 'View receipt',
  },
  'billing.payment.failed': {
    mandatory: true,
    tone: 'danger',
    importance: 'urgent',
    headline: (n) => `Payment of ${amountOr(n, 'your bill')} didn’t go through`,
    summary: () => 'Update your payment method or pay another way.',
    action: 'Fix payment',
  },
  'billing.autopay.upcoming': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) => `Autopay will take ${amountOr(n, 'your balance')} tomorrow`,
    summary: (n) => `Autopay pays ${bill(n)} on its due date.`,
    action: 'View bill',
  },
  'billing.refund.upcoming': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) => `A refund of ${amountOr(n, 'unused credit')} is on its way`,
    summary: () => 'Unused credit will be refunded to your payment method soon.',
    action: 'View billing',
  },
  'billing.lesson.credit_returned': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) => `${amountOr(n, 'Lesson credit')} returned to your credit`,
    summary: (n) =>
      `The lesson on ${n.effectiveFrom ?? 'your calendar'} was cancelled. You can use this credit for future lessons.`,
    action: 'View billing',
  },
  'billing.classroom.changed': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.classroomTitle ?? 'Your class'} is changing`,
    summary: (n) =>
      `From ${n.effectiveFrom ?? 'the date shown'}, ${CLASSROOM_CHANGE_COPY[n.changeKind ?? ''] ?? 'the class changes as staff described.'} Lessons before then are unchanged.`,
    action: 'View billing',
  },
  'billing.classroom.price_changed': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: (n) =>
      `The lesson price for ${n.classroomTitle ?? 'your class'} is changing`,
    summary: (n) =>
      `From ${n.effectiveFrom ?? 'the date shown'}, each lesson goes from ${n.previousAmount ?? 'the current price'} to ${amountOr(n, 'the new price')}. Lessons before then, and lessons priced when you booked, keep their price.`,
    action: 'View billing',
  },
  'billing.extra_lesson.booked': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `Extra lesson booked for ${n.classroomTitle ?? 'your class'}`,
    summary: (n) =>
      `${n.bookedBy === 'staff' ? 'The academy' : 'The family'} booked one more lesson on ${n.lessonAt ?? 'the date shown'}. It is on your calendar and paid like your weekly lessons.`,
    action: 'View calendar',
  },
  'billing.extra_lesson.added': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `Extra lesson added for ${n.classroomTitle ?? 'your class'}`,
    summary: (n) =>
      `We booked one more lesson on ${n.lessonAt ?? 'the date shown'}. ${
        n.amount === null
          ? 'It is paid like your weekly lessons.'
          : `Your credit doesn’t cover it yet, so we’ll ask you to add ${n.amount} before the lesson.`
      }`,
    action: 'View calendar',
  },
  'billing.lesson_proposal.received': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) =>
      `${n.tutorName ?? 'Your tutor'} proposed extra lessons for ${n.classroomTitle ?? 'your class'}`,
    summary: (n) =>
      `${lessons(n)} from ${n.lessonAt ?? 'the date shown'}. See the price and accept all, some or none${
        n.dueDate ? ` by ${n.dueDate}` : ''
      }. Nothing is booked until you accept.`,
    action: 'Review lessons',
  },
  'billing.lesson_proposal.approval_needed': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.tutorName ?? 'A tutor'} proposed extra lessons`,
    summary: (n) =>
      `${lessons(n)} for ${n.classroomTitle ?? 'a class'}. The family is asked once you approve.`,
    action: 'Review proposal',
  },
  'billing.lesson_proposal.accepted': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    headline: (n) => `Extra lessons accepted for ${n.classroomTitle ?? 'your class'}`,
    summary: (n) =>
      `${lessons(n)} from ${n.lessonAt ?? 'the date shown'} are booked and on your calendar. They’re paid like your weekly lessons.`,
    action: 'View calendar',
  },
  'billing.lesson_proposal.declined': {
    mandatory: false,
    tone: 'warning',
    importance: 'normal',
    headline: (n) =>
      `Extra lessons for ${n.classroomTitle ?? 'your class'} weren’t accepted`,
    summary: (n) =>
      `The times are free again.${n.declineReason ? ` Reason: ${n.declineReason}` : ''}`,
    action: 'View proposals',
  },
  'billing.lesson_proposal.expired': {
    mandatory: false,
    tone: 'warning',
    importance: 'normal',
    headline: (n) => `Your proposal for ${n.classroomTitle ?? 'your class'} expired`,
    summary: () =>
      'The family didn’t answer in time, so nothing was booked and the times are free again.',
    action: 'View proposals',
  },
  'billing.lesson_proposal.withdrawn': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) =>
      `Proposed lessons for ${n.classroomTitle ?? 'your class'} were withdrawn`,
    summary: () =>
      'Nothing was booked or charged. Any payment you made stays as your credit.',
    action: 'View billing',
  },
  'billing.class_offer.received': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) =>
      `${n.tutorName ?? 'Your tutor'} offered a new ${n.subjectName ?? 'weekly'} class`,
    summary: (n) =>
      `Weekly on ${n.lessonAt ?? 'the time shown'}. Choose which child it’s for, or add them, then see the price${
        n.dueDate ? ` by ${n.dueDate}` : ''
      }. Nothing is booked until you pay or agree to the terms.`,
    action: 'Review offer',
  },
  'billing.class_offer.approval_needed': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.tutorName ?? 'A tutor'} offered a new class to a family`,
    summary: (n) =>
      `${n.subjectName ?? 'A weekly class'} on ${n.lessonAt ?? 'the time shown'}. The family is asked once you approve.`,
    action: 'Review offer',
  },
  'billing.class_offer.booked': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    headline: (n) =>
      `${n.learnerName ?? 'The family'} booked your ${n.subjectName ?? 'new'} class`,
    summary: (n) =>
      `Weekly on ${n.lessonAt ?? 'the time offered'}. The classroom is being set up and the lessons are on your calendar.`,
    action: 'View offers',
  },
  'billing.class_offer.declined': {
    mandatory: false,
    tone: 'warning',
    importance: 'normal',
    headline: (n) => `Your ${n.subjectName ?? 'class'} offer wasn’t taken`,
    summary: (n) =>
      `The weekly time is free again.${n.declineReason ? ` Reason: ${n.declineReason}` : ''}`,
    action: 'View offers',
  },
  'billing.class_offer.expired': {
    mandatory: false,
    tone: 'warning',
    importance: 'normal',
    headline: (n) => `Your ${n.subjectName ?? 'class'} offer expired`,
    summary: () =>
      'The family didn’t book in time, so nothing was booked and the weekly time is free again.',
    action: 'View offers',
  },
  'billing.class_offer.withdrawn': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) => `The ${n.subjectName ?? 'new class'} offer was withdrawn`,
    summary: () => 'Nothing was booked or charged.',
    action: 'View billing',
  },
  'billing.offer.ending': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.offerLabel ?? 'Your saving'} is ending`,
    summary: (n) =>
      `A class has ended, so ${n.classroomTitle ?? 'your other class'} no longer qualifies for ${n.offerLabel ?? 'the saving'}. Lessons from ${n.effectiveFrom ?? 'the date shown'} are at the usual price. Book another class to keep it.`,
    action: 'View billing',
  },
  'billing.payment_option.changed': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: (n) => `How you pay for ${n.classroomTitle ?? 'a class'} is changing`,
    summary: (n) =>
      `From ${n.effectiveFrom ?? 'the date shown'}, ${
        n.toOption === 'pay_after'
          ? 'lessons are billed after each month instead of paid from credit.'
          : 'lessons are paid from credit you add in advance.'
      }`,
    action: 'View billing',
  },
  'billing.booking.payment_request': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: () => 'Finish your booking',
    summary: (n) =>
      n.toOption === 'pay_after'
        ? `Review and accept the pay-after terms to confirm it. We hold the time until ${n.dueDate ?? 'the date shown'}.`
        : `Add ${amountOr(n, 'the starting credit')} to confirm it. We hold the time until ${n.dueDate ?? 'the date shown'}.`,
    action: 'Finish booking',
  },
  'billing.booking.past_due_approved': {
    mandatory: true,
    tone: 'info',
    importance: 'important',
    headline: () => 'Pay-after booking approved',
    summary: () =>
      'Your original hold ended. Choose another time within 7 days of approval.',
    action: 'Choose another time',
  },
  'billing.booking.past_due_declined': {
    mandatory: true,
    tone: 'warning',
    importance: 'important',
    headline: () => 'We could not confirm your pay-after booking',
    summary: () =>
      'Your account has a past-due balance, so the time was released. Pay what is due, or book with lesson credit, and then choose a time again.',
    action: 'View billing',
  },
  'billing.coming_up': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    // TASK-023: the notice window before the 1st (REQ-012 "Coming up").
    headline: (n) =>
      n.amount === null
        ? `Coming up: your lessons bill${n.estimate ? ` of about ${n.estimate}` : ''}`
        : n.paidInFull
          ? 'Coming up: your credit covers next month'
          : `Coming up: ${n.amount} top-up for next month’s lessons`,
    summary: (n) =>
      `${
        n.amount === null
          ? ''
          : n.paidInFull
            ? 'No top-up is needed for next month’s lessons. '
            : `Next month’s top-up is due${due(n)}. `
      }${n.estimate ? `Pay-after lessons this month come to about ${n.estimate} so far; that bill follows after the month ends.` : ''}`.trim(),
    action: 'View billing',
  },
  'billing.gift.received': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    iconKey: 'Star',
    headline: (n) => `${n.fromName ?? 'A family'} sent you a gift`,
    summary: (n) =>
      `${n.amount ? `${n.amount}, with a card. ` : 'With a card. '}It comes to you in full with your next pay. Write them a thank-you note.`,
    action: 'Open the card',
  },
  'billing.gift.thanked': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    iconKey: 'MessageSquareHeart',
    headline: (n) => `${n.tutorName ?? 'Your tutor'} sent you a thank-you note`,
    summary: (n) =>
      n.notePreview ? `“${n.notePreview}”` : 'Open it to read what they wrote.',
    action: 'Read the note',
  },
  'billing.gift.passed_on': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    iconKey: 'CheckCircle2',
    headline: (n) => `${n.amount ?? 'Your gifts'} in gifts came with your pay`,
    summary: () => 'The academy has paid you the gifts families sent.',
    action: 'View gifts',
  },
  'billing.card.expiring': {
    mandatory: false,
    tone: 'warning',
    importance: 'important',
    headline: (n) =>
      `Your card${n.cardLast4 ? ` ending ${n.cardLast4}` : ''} expires soon`,
    summary: (n) =>
      `It expires ${n.cardExpiry ?? 'soon'}. Save a new card so autopay keeps paying top-ups and bills.`,
    action: 'Update card',
  },
  'billing.tutor_earnings.ready': {
    mandatory: false,
    tone: 'info',
    importance: 'normal',
    headline: (n) =>
      `Your earnings statement${n.earningsMonth ? ` for ${n.earningsMonth}` : ''} is ready`,
    summary: () =>
      'Family statements went out. See what is payable, what waits for family payment, and any late adjustments.',
    action: 'View earnings',
  },
  'billing.tutor_payout.recorded': {
    mandatory: false,
    tone: 'success',
    importance: 'normal',
    headline: (n) =>
      n.changeKind === 'corrected'
        ? `Your payment was corrected to ${amountOr(n, 'a new amount')}`
        : `Your payment of ${amountOr(n, 'your earnings')} was recorded`,
    summary: (n) =>
      `${n.effectiveFrom ? `Paid on ${n.effectiveFrom}. ` : ''}Tell your academy if it doesn’t match what you received.`,
    action: 'View earnings',
  },
  'billing.bills_to_review': {
    mandatory: false,
    tone: 'warning',
    importance: 'important',
    headline: (n) =>
      n.billsToReview === 1
        ? '1 bill is ready to review'
        : `${n.billsToReview} bills are ready to review`,
    summary: (n) => {
      if (!n.billsFlagged)
        return 'Bills with nothing to check are sent automatically when the review period ends.';
      const held =
        n.billsFlagged === n.billsToReview
          ? n.billsToReview === 1
            ? 'It won’t'
            : 'They won’t'
          : `${n.billsFlagged} won’t`;
      return `${held} go to families until someone approves ${n.billsFlagged === 1 ? 'it' : 'them'}.`;
    },
    action: 'Review bills',
  },
  'billing.tutor_rate.submitted': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.tutorName ?? 'A tutor'} asked for a new rate`,
    summary: (n) =>
      `${amountOr(n, 'A new rate')} per lesson for ${n.rateFor ?? 'their lessons'} from ${n.effectiveFrom ?? 'the date shown'}. It doesn’t apply until it’s approved.`,
    action: 'Review rate',
  },
  'billing.tutor_rate.approved': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    headline: (n) => `Your rate for ${n.rateFor ?? 'your lessons'} was approved`,
    summary: (n) =>
      `You earn ${amountOr(n, 'the new rate')} per lesson from ${n.effectiveFrom ?? 'the date shown'}. Lessons priced when they were booked keep their rate.`,
    action: 'View rates',
  },
  'billing.tutor_rate.declined': {
    mandatory: false,
    tone: 'warning',
    importance: 'important',
    headline: (n) => `Your rate for ${n.rateFor ?? 'your lessons'} wasn’t approved`,
    summary: (n) =>
      `You asked for ${amountOr(n, 'a new rate')} per lesson. ${n.declineReason ? `Reason: ${n.declineReason} ` : ''}Your current rate stays the same, and you can ask again.`,
    action: 'View rates',
  },
  'billing.tutor_pay_request.submitted': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) =>
      `${n.tutorName ?? 'A tutor'} asked ${n.amount ? `to be paid ${n.amount} an hour` : 'for new rates'}`,
    summary: (n) =>
      `${n.needsReview ? 'It needs review: there’s no tutor rate range in that currency yet. ' : ''}Approve it to set what they’re paid, or decline it with a reason.`,
    action: 'Review pay',
  },
  'billing.tutor_pay_request.approved': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    headline: (n) =>
      n.amount
        ? `Your pay of ${n.amount} an hour was approved`
        : 'Your new rates were approved',
    summary: (n) =>
      `It applies to your lessons from ${n.effectiveFrom ?? 'the date shown'}. Your rates are on the Rates tab.`,
    action: 'View rates',
  },
  'billing.tutor_pay_request.declined': {
    mandatory: false,
    tone: 'warning',
    importance: 'important',
    headline: () => 'Your pay request wasn’t approved',
    summary: (n) =>
      `${n.amount ? `You asked for ${n.amount} an hour. ` : ''}${n.declineReason ? `Reason: ${n.declineReason} ` : ''}The academy will set your rate with you.`,
    action: 'View rates',
  },
  'billing.family_currency.unavailable': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) =>
      `${n.fromName ?? 'A parent'} would like to pay in ${n.currency ?? 'another currency'}`,
    summary: (n) =>
      `They can only request classes until families can pay in ${n.currency ?? 'it'}, or you choose another currency for the family.`,
    action: 'Review currencies',
  },
  'billing.cancellation_terms.submitted': {
    mandatory: false,
    tone: 'info',
    importance: 'important',
    headline: (n) => `${n.tutorName ?? 'A tutor'} asked for new cancellation terms`,
    summary: (n) =>
      `${n.cancellationTerms ? `${n.cancellationTerms} ` : ''}They don’t apply until they’re approved.`,
    action: 'Review terms',
  },
  'billing.cancellation_terms.approved': {
    mandatory: false,
    tone: 'success',
    importance: 'important',
    headline: () => 'Your cancellation terms were approved',
    summary: (n) =>
      `${n.cancellationTerms ? `${n.cancellationTerms} ` : ''}They apply to new bookings. Classes already booked keep their terms.`,
    action: 'View terms',
  },
  'billing.cancellation_terms.declined': {
    mandatory: false,
    tone: 'warning',
    importance: 'important',
    headline: () => 'Your cancellation terms weren’t approved',
    summary: (n) =>
      `${n.declineReason ? `Reason: ${n.declineReason} ` : ''}Your current terms stay the same, and you can ask again.`,
    action: 'View terms',
  },
  'billing.refund.sent': {
    mandatory: true,
    tone: 'success',
    importance: 'normal',
    headline: (n) => `Refund of ${amountOr(n, 'your credit')} sent`,
    summary: () => 'It can take 5–10 business days to reach your account.',
    action: 'View billing',
  },
};

export const BILLING_NOTICE_VERBS = Object.keys(
  BILLING_NOTICE_SPECS,
) as BillingNoticeVerbVM[];

export function isBillingNoticeVerb(value: unknown): value is BillingNoticeVerbVM {
  return typeof value === 'string' && value in BILLING_NOTICE_SPECS;
}

/** Formats minor units in the currency's own precision; null when either is missing. */
export function formatBillingAmount(amountMinor: unknown, currency: unknown) {
  if (typeof amountMinor !== 'number' || typeof currency !== 'string' || !currency) {
    return null;
  }
  try {
    const formatter = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: currency.toUpperCase(),
    });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / 10 ** digits);
  } catch {
    return null;
  }
}

/** The start of a thank-you note, cut at a word, for the notice summary. */
function notePreviewOf(value: unknown) {
  const text = asText(value)?.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (text.length <= 140) return text;
  const cut = text.slice(0, 140);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 100))}…`;
}

function asText(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function billingNoticeCopy(
  payload: Record<string, unknown>,
): BillingNoticeCopyInput {
  return {
    amount: formatBillingAmount(payload.amountMinor, payload.currency),
    currency: asText(payload.currency),
    previousAmount: formatBillingAmount(payload.previousAmountMinor, payload.currency),
    paidInFull: payload.amountMinor === 0,
    documentNumber: asText(payload.documentNumber),
    dueDate: asText(payload.dueDate),
    familyName: asText(payload.familyName),
    toOption: asText(payload.toOption),
    effectiveFrom: asText(payload.effectiveFrom),
    classroomTitle: asText(payload.classroomTitle),
    changeKind: asText(payload.changeKind),
    itemCount: Array.isArray(payload.documentIds) ? payload.documentIds.length : 0,
    statementMonth: asText(payload.statementMonth),
    cardLast4: asText(payload.cardLast4),
    cardExpiry: asText(payload.cardExpiry),
    estimate: formatBillingAmount(payload.estimateMinor, payload.currency),
    earningsMonth: asText(payload.earningsMonth),
    tutorName: asText(payload.tutorName),
    rateFor: asText(payload.rateFor),
    needsReview: payload.needsReview === true,
    declineReason: asText(payload.declineReason),
    cancellationTerms: cancellationTermsText(payload),
    offerLabel: asText(payload.offerLabel),
    lessonAt: asText(payload.lessonAt),
    bookedBy:
      payload.bookedBy === 'staff' || payload.bookedBy === 'family'
        ? payload.bookedBy
        : null,
    lessonCount: typeof payload.lessonCount === 'number' ? payload.lessonCount : null,
    subjectName: asText(payload.subjectName),
    fromName: asText(payload.fromName),
    notePreview: notePreviewOf(payload.notePreview),
    learnerName: asText(payload.learnerName),
    billsToReview: typeof payload.billsToReview === 'number' ? payload.billsToReview : 0,
    billsFlagged: typeof payload.billsFlagged === 'number' ? payload.billsFlagged : 0,
  };
}

function cancellationTermsText(payload: Record<string, unknown>) {
  const allowance = payload.lateCancelAllowancePerMonth;
  if (typeof allowance !== 'number') return null;
  if (allowance === 0) return 'No late cancellations forgiven.';
  return `${allowance} late ${allowance === 1 ? 'cancellation' : 'cancellations'} forgiven each month. Late moves ${payload.lateMovesCount ? 'count' : 'don’t count'} toward it.`;
}

/** Tutor rate notices: staff review the request; the tutor sees their rates. */
const TUTOR_RATE_PATHS: Record<string, string> = {
  submitted: 'admin/billing/tutor-rates',
  approved: 'teaching/rates',
  declined: 'teaching/rates',
};
const CANCELLATION_TERMS_PATHS: Record<string, string> = {
  submitted: 'admin/billing/tutor-rates',
  approved: 'teaching/cancellations',
  declined: 'teaching/cancellations',
};

/** A tutor's proposal (ADR-032): each reader opens where they act on it. */
const LESSON_PROPOSAL_PATHS: Record<string, string> = {
  tutor: 'teaching/extra',
  staff: 'admin/billing/proposals',
};

/** A tutor's new class offer (ADR-032 §7); families open Billing, where the offer is. */
const CLASS_OFFER_PATHS: Record<string, string> = {
  tutor: 'teaching/new-class',
  staff: 'admin/billing/proposals',
};

/** ADR-033: the tutor opens the gifts they received; the family, the gifts they sent. */
const GIFT_PATHS: Record<string, string> = {
  tutor: 'gifts?tab=received',
  family: 'gifts',
};

function billingHref(payload: Record<string, unknown>) {
  const orgSlug = asText(payload.orgSlug);
  const giftPath = GIFT_PATHS[asText(payload.giftFor) ?? ''];
  if (giftPath) {
    const giftId = asText(payload.giftId);
    const path = giftId
      ? `${giftPath}${giftPath.includes('?') ? '&' : '?'}gift=${encodeURIComponent(giftId)}`
      : giftPath;
    return `${orgSlug ? `/${orgSlug}` : '..'}/${path}`;
  }
  const proposalPath =
    LESSON_PROPOSAL_PATHS[asText(payload.proposalFor) ?? ''] ??
    CLASS_OFFER_PATHS[asText(payload.classOfferFor) ?? ''];
  if (proposalPath) return `${orgSlug ? `/${orgSlug}` : '..'}/${proposalPath}`;
  const tutorPath =
    TUTOR_RATE_PATHS[asText(payload.tutorRate) ?? ''] ??
    CANCELLATION_TERMS_PATHS[asText(payload.cancellationTerms) ?? ''];
  if (tutorPath) return `${orgSlug ? `/${orgSlug}` : '..'}/${tutorPath}`;
  // ADR-043 §3: where staff offer a currency.
  if (payload.familyCurrency === 'unavailable')
    return `${orgSlug ? `/${orgSlug}` : '..'}/admin/settings/payments/currencies`;
  if (typeof payload.billsToReview === 'number')
    return `${orgSlug ? `/${orgSlug}` : '..'}/admin/billing/review`;
  // An extra lesson opens the tutor's calendar (ADR-025).
  if (asText(payload.lessonAt)) return `${orgSlug ? `/${orgSlug}` : '..'}/class-schedule`;
  // A staff-made booking opens in the booking flow, on its hold (TASK-033).
  const holdId = asText(payload.holdId);
  // A tutor's earnings statement opens the Earnings screen on its month (TASK-031).
  const earningsMonth = asText(payload.earningsMonth);
  if (earningsMonth)
    return `${orgSlug ? `/${orgSlug}` : '..'}/earnings?month=${encodeURIComponent(earningsMonth)}`;
  if (holdId)
    return `${orgSlug ? `/${orgSlug}` : '..'}/book?hold=${encodeURIComponent(holdId)}`;
  const base = orgSlug ? `/${orgSlug}/billing` : '../billing';
  return `${base}${billingQuery(payload)}`;
}

/**
 * The Billing screen's query for a notice (TASK-025): the family, the open
 * items to preselect for **Pay all due**, and the classroom to highlight.
 * Web and mobile Billing read the same `family`, `items` and `classroom`.
 */
export function billingQuery(payload: Record<string, unknown>) {
  const params = new URLSearchParams();
  // Tutor rate and terms notices have no family or bill; mobile opens Teaching.
  const tutorRate = asText(payload.tutorRate);
  if (tutorRate) params.set('tutorRate', tutorRate);
  const cancellationTerms = asText(payload.cancellationTerms);
  if (cancellationTerms) params.set('cancellationTerms', cancellationTerms);
  // Staff review bills on the web; mobile opens the notice itself.
  if (typeof payload.billsToReview === 'number') params.set('billsToReview', '1');
  const familyId = asText(payload.familyId);
  if (familyId) params.set('family', familyId);
  const ids = Array.isArray(payload.documentIds)
    ? payload.documentIds.filter((value): value is string => typeof value === 'string')
    : [];
  const documentId = asText(payload.documentId);
  const items = ids.length ? ids : documentId ? [documentId] : [];
  if (items.length) params.set('items', items.slice(0, 20).join(','));
  const classroomId = asText(payload.classroomId);
  if (classroomId) params.set('classroom', classroomId);
  // TASK-031: a tutor earnings statement opens Earnings on its month instead.
  const earningsMonth = asText(payload.earningsMonth);
  if (earningsMonth) params.set('earningsMonth', earningsMonth);
  const query = params.toString();
  return query ? `?${query}` : '';
}

type BillingDefinition = {
  eventType: BillingNoticeVerbVM;
  tabKey: 'payment';
  importance: 'normal' | 'important' | 'urgent';
  notification: {
    defaultChannels: NotificationDeliveryChannel[];
    mandatoryChannels?: NotificationDeliveryChannel[];
    timing: 'immediate';
    presenceAware: false;
    prefKey: 'billing';
  };
  resolveRecipients: (
    supabase: SupabaseServiceClient,
    event: ActivityEventRow,
  ) => Promise<string[]>;
  render: (event: ActivityEventRow) => {
    verb: BillingNoticeVerbVM;
    leading: InboxLeadingVM;
    headline: { primary: string; secondary?: string };
    summary: string;
    actionButton: { label: string; variant: 'default'; href: string };
    metadata: Record<string, unknown>;
  };
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function buildBillingNoticeDefinitions(): Record<string, BillingDefinition> {
  const definitions: Record<string, BillingDefinition> = {};
  for (const verb of BILLING_NOTICE_VERBS) {
    const spec = BILLING_NOTICE_SPECS[verb];
    definitions[verb] = {
      eventType: verb,
      tabKey: 'payment',
      importance: spec.importance,
      notification: {
        defaultChannels: ['push', 'email'],
        ...(spec.mandatory ? { mandatoryChannels: ['email'] } : {}),
        timing: 'immediate',
        // A bill is not a chat: being online does not mean they have seen it.
        presenceAware: false,
        prefKey: 'billing',
      },
      resolveRecipients: (supabase, event) =>
        resolveRecipientsForActivityEvent(supabase, event),
      render: (event) => {
        const payload = asRecord(event.payload);
        const copy = billingNoticeCopy(payload);
        return {
          verb,
          leading: {
            kind: 'icon',
            iconKey: spec.iconKey ?? 'CreditCard',
            tone: spec.tone,
          },
          headline: {
            primary: spec.headline(copy),
            ...(copy.familyName ? { secondary: copy.familyName } : {}),
          },
          summary: spec.summary(copy),
          actionButton: {
            label: spec.action,
            variant: 'default',
            href: billingHref(payload),
          },
          metadata: {
            familyId: asText(payload.familyId),
            documentId: asText(payload.documentId),
            paymentId: asText(payload.paymentId),
            refundId: asText(payload.refundId),
            holdId: asText(payload.holdId),
            // Push carries these so mobile opens Billing with items preselected.
            billingQuery: billingQuery(payload),
          },
        };
      },
    };
  }
  return definitions;
}
