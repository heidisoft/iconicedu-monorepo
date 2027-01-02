import type { BillingNoticeVerbVM } from '@iconicedu/shared-types';
import { addDays } from './billing-documents-plan';

/** Reminders wait for a civil hour in the billing timezone (TASK-025). */
export const REMINDER_EARLIEST_LOCAL_TIME = '09:00';
/** "Due soon" goes this many days before the due date. */
export const DUE_SOON_DAYS = 3;

export type PaymentReminder = {
  verb: Extract<
    BillingNoticeVerbVM,
    | 'billing.payment.due_soon'
    | 'billing.payment.due_today'
    | 'billing.payment.past_due'
    | 'billing.autopay.upcoming'
  >;
  /** Distinguishes the two past-due notices, so each goes once. */
  key: string;
};

/**
 * Which reminder an unpaid bill gets today, if any (TASK-025). Pure: the sweep
 * calls it every run and the outbox dedupe key makes each reminder go once, so
 * a run that misses a day just skips that reminder rather than sending it late
 * (a "due soon" sent on the due date would be wrong).
 *
 * - With autopay on, the family hears the day before the charge instead of the
 *   due-soon and due-today reminders; a failed charge sends its own notice.
 * - Past due goes the day after the due date and on the last day of the grace
 *   period, when lessons are about to pause; never daily.
 * - Nothing before 09:00 local time.
 */
export function planPaymentReminder(input: {
  today: string;
  localTime: string;
  dueDate: string;
  gracePeriodDays: number;
  autopay: boolean;
}): PaymentReminder | null {
  if (input.localTime < REMINDER_EARLIEST_LOCAL_TIME) return null;
  const { today, dueDate } = input;
  if (input.autopay) {
    if (today === addDays(dueDate, -1))
      return { verb: 'billing.autopay.upcoming', key: 'autopay_upcoming' };
  } else {
    if (today === addDays(dueDate, -DUE_SOON_DAYS))
      return { verb: 'billing.payment.due_soon', key: 'due_soon' };
    if (today === dueDate) return { verb: 'billing.payment.due_today', key: 'due_today' };
  }
  if (today === addDays(dueDate, 1))
    return { verb: 'billing.payment.past_due', key: 'past_due' };
  const lastGraceDay = addDays(dueDate, Math.max(input.gracePeriodDays, 1));
  if (input.gracePeriodDays > 1 && today === lastGraceDay)
    return { verb: 'billing.payment.past_due', key: 'past_due_final' };
  return null;
}

const REMINDER_ORDER: PaymentReminder['verb'][] = [
  'billing.payment.past_due',
  'billing.payment.due_today',
  'billing.payment.due_soon',
  'billing.autopay.upcoming',
];

export interface ReminderDocument {
  id: string;
  dueDate: string;
  outstandingMinor: number;
}

export interface FamilyReminder {
  verb: PaymentReminder['verb'];
  /** One per family, event and day: `billing_notice:family:<account>:<key>`. */
  key: string;
  /** Everything due by the latest due date that triggered it: what Pay all due preselects. */
  documentIds: string[];
  amountMinor: number;
  /** The earliest due date among the documents that triggered it. */
  dueDate: string;
}

/**
 * TASK-017: one combined reminder per family for each event on a day, instead
 * of one per top-up or bill. Each document is planned as before
 * (`planPaymentReminder`); documents that trigger the same event that day are
 * merged, and the reminder covers every open document due by then, so its
 * **Pay all due** link settles them together. The key carries the event and
 * the local date, so a rerun the same day never sends twice.
 */
export function planFamilyReminders(input: {
  today: string;
  localTime: string;
  gracePeriodDays: number;
  autopay: boolean;
  documents: ReminderDocument[];
}): FamilyReminder[] {
  const open = input.documents.filter((document) => document.outstandingMinor > 0);
  const triggered = new Map<PaymentReminder['verb'], ReminderDocument[]>();
  for (const document of open) {
    const reminder = planPaymentReminder({
      today: input.today,
      localTime: input.localTime,
      dueDate: document.dueDate,
      gracePeriodDays: input.gracePeriodDays,
      autopay: input.autopay,
    });
    if (!reminder) continue;
    triggered.set(reminder.verb, [...(triggered.get(reminder.verb) ?? []), document]);
  }
  return REMINDER_ORDER.flatMap((verb) => {
    const documents = triggered.get(verb);
    if (!documents?.length) return [];
    const dueDates = documents.map((document) => document.dueDate).sort();
    const latest = dueDates[dueDates.length - 1]!;
    const covered = open
      .filter((document) => document.dueDate <= latest)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
    return [
      {
        verb,
        key: `${verb.split('.').pop()}:${input.today}`,
        documentIds: covered.map((document) => document.id),
        amountMinor: covered.reduce(
          (sum, document) => sum + document.outstandingMinor,
          0,
        ),
        dueDate: dueDates[0]!,
      },
    ];
  });
}

/**
 * REQ-015: a saved card that autopay uses is flagged in the month before it
 * expires and again in its last month, once each. Returns the reminder's key
 * part, or null. `today` is a billing-timezone date.
 */
export function planCardExpiryReminder(input: {
  today: string;
  localTime: string;
  expMonth: number | null;
  expYear: number | null;
}): { key: string; expiry: string } | null {
  if (input.localTime < REMINDER_EARLIEST_LOCAL_TIME) return null;
  if (!input.expMonth || !input.expYear) return null;
  const [year, month] = input.today.split('-').map(Number) as [number, number];
  const monthsLeft = (input.expYear - year) * 12 + (input.expMonth - month);
  if (monthsLeft < 0 || monthsLeft > 1) return null;
  const expiry = `${String(input.expMonth).padStart(2, '0')}/${input.expYear}`;
  return {
    key: `${input.expYear}-${String(input.expMonth).padStart(2, '0')}:${monthsLeft === 0 ? 'this_month' : 'next_month'}`,
    expiry,
  };
}

/** The last day of grace for something due on `dueDate`. */
export function graceEndsOn(dueDate: string, gracePeriodDays: number) {
  return addDays(dueDate, Math.max(gracePeriodDays, 0));
}
