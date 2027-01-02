'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import {
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CREDIT_SAFETY_COPY,
  OFFER_COPY,
} from '@iconicedu/shared-types';
import type {
  BookingHoldVM,
  CheckoutCardChoices,
  FirstCreditPurchaseOption,
  WeeklySlotVM,
} from '@iconicedu/shared-types';
import {
  Button,
  Checkbox,
  Label,
  Loader2,
  RadioGroup,
  RadioGroupItem,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';
import {
  FIRST_PURCHASE_LABELS,
  lessonDateLabel,
  weeklyLabel,
} from '@iconicedu/web/lib/booking/booking.api';
import { asksForCard, BookingCardOffer } from './booking-card-offer';

export const BOOKING_CARD =
  'rounded-3xl bg-card p-5 text-sm shadow-soft outline-none sm:p-7';

function formatBillDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "January 2027" from the API's "2027-01". */
function formatBillMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "Every Tuesday at 5:00 PM" for a booking reopened from its link, without its slot. */
function weeklyLabelOf(startAt: string | undefined, timezone: string) {
  if (!startAt) return 'Your weekly time';
  const start = new Date(startAt);
  const day = start.toLocaleDateString('en-US', { weekday: 'long', timeZone: timezone });
  const time = start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
  });
  return `Every ${day} at ${time}`;
}

export type BookingReviewProps = {
  hold: BookingHoldVM;
  slot: WeeklySlotVM | null;
  timezone: string;
  busy: string | null;
  /** `success` while the payment is being confirmed; `cancelled` after leaving Stripe. */
  paymentReturned: string | null;
  /** The payment is already taking longer than usual. */
  paymentLate: boolean;
  /** How long confirming may take before the page says it is late. */
  slowAfterMs: number;
  homePath: string;
  fromSignup: boolean;
  acceptedTerms: boolean;
  onAcceptTerms: (accepted: boolean) => void;
  cardChoices: CheckoutCardChoices;
  onCardChoicesChange: (choices: CheckoutCardChoices) => void;
  onChangePurchase: (option: FirstCreditPurchaseOption) => void;
  onBack: () => void;
  /** After a confirmed booking: book the next class for the same child. */
  onBookAnother?: () => void;
  /** `withCard`: go on to save a card once the booking is confirmed. */
  onConfirmPayAfter: (withCard: boolean) => void;
  onPay: (withCard: boolean) => void;
  /** The open payment or card form, shown in place of the buttons that opened it. */
  payment?: React.ReactNode;
  /** Shown as the last booking step, under the earlier choices, not as its own card. */
  embedded?: boolean;
};

/**
 * The held time: what is booked, what it costs today, and one button. Paying ahead
 * chooses how many lessons to pay for; paying after shows the first bill instead.
 * Both read the same way, and paying happens here rather than in a window on top.
 */
export function BookingReview(props: BookingReviewProps) {
  const { hold, busy, paymentReturned, onBack, embedded = false } = props;

  if (hold.status === 'confirmed') return <BookingConfirmed {...props} />;

  if (paymentReturned === 'success' && hold.status === 'held')
    return (
      <ConfirmingPayment
        late={props.paymentLate}
        slowAfterMs={props.slowAfterMs}
        billingPath={`${props.homePath}/billing`}
      />
    );

  if (hold.status !== 'held')
    return (
      <div className={cn(BOOKING_CARD, 'flex flex-col items-start gap-4')}>
        <p>
          {hold.replacementBooking
            ? 'Your payment was added as family credit. Choose another time or request a refund from Billing.'
            : hold.approvedRebooking
              ? 'Pay-after booking was approved. Choose another time to review and confirm.'
              : 'This time is no longer held. Check Billing if you already paid.'}
        </p>
        <Button onClick={onBack} disabled={busy !== null}>
          Choose a time again
        </Button>
      </div>
    );

  const details = <HeldBooking {...props} />;
  if (embedded) return details;
  return (
    <div className={BOOKING_CARD}>
      {details}
      <Button
        variant="link"
        className="mt-4 h-auto p-0"
        onClick={onBack}
        disabled={busy !== null}
      >
        Choose a different time
      </Button>
    </div>
  );
}

/** Waiting for the payment to be recorded. When that takes long, it says what to do. */
function ConfirmingPayment({
  late,
  slowAfterMs,
  billingPath,
}: {
  late: boolean;
  slowAfterMs: number;
  billingPath: string;
}) {
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setWaited(true), slowAfterMs);
    return () => clearTimeout(timer);
  }, [slowAfterMs]);
  const slow = late || waited;

  return (
    <div className={cn(BOOKING_CARD, 'flex items-start gap-3')}>
      {slow ? (
        <Clock className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      ) : (
        <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin" aria-hidden />
      )}
      <div className="flex flex-col items-start gap-4">
        <div role="status">
          {slow ? (
            <>
              <p className="font-medium">This is taking longer than usual</p>
              <p className="mt-1 text-muted-foreground">
                You’ve paid, so please don’t pay again. We’re still checking, and this
                page will update by itself. You can also close it: your payment will show
                in Billing once it is confirmed.
              </p>
            </>
          ) : (
            <p>
              Confirming payment... You can close this page; your booking will be
              confirmed when the payment is.
            </p>
          )}
        </div>
        {slow ? (
          <Button asChild variant="outline">
            <Link href={billingPath}>Go to Billing</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function HeldBooking({
  hold,
  slot,
  timezone,
  busy,
  paymentReturned,
  acceptedTerms,
  onAcceptTerms,
  cardChoices,
  onCardChoicesChange,
  onChangePurchase,
  onConfirmPayAfter,
  onPay,
  payment,
}: BookingReviewProps) {
  const money = (minor: number) => formatMinor(minor, hold.currency);
  const [termsMissing, setTermsMissing] = React.useState(false);
  // The choice shows at once; the API then holds the time again with it.
  const [picked, setPicked] = React.useState<FirstCreditPurchaseOption | null>(null);
  const reholding = Boolean(busy?.startsWith('hold:'));
  const chosen = reholding && picked ? picked : hold.selectedFirstPurchase;
  const selected = hold.firstPurchaseOptions.find((option) => option.option === chosen);
  const prepaid = hold.paymentOption === 'lesson_credit';
  const dueTodayMinor = prepaid ? (selected?.chargeTodayMinor ?? 0) : 0;
  const addCard = asksForCard(hold, dueTodayMinor);
  const terms = hold.payAfterTerms;
  const first = hold.lessons[0];

  const confirm = (withCard: boolean) => {
    if (prepaid) return onPay(withCard);
    if (!acceptedTerms) {
      setTermsMissing(true);
      document.getElementById('pay-after-terms')?.focus();
      return;
    }
    onConfirmPayAfter(withCard);
  };

  const buttonLabel = prepaid
    ? dueTodayMinor > 0
      ? 'Continue to payment'
      : addCard
        ? 'Book using your credit and add a card'
        : 'Book using your credit'
    : addCard
      ? 'Add card and book'
      : 'Confirm booking';

  return (
    <div className="flex flex-col gap-6 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-semibold tracking-tight">
            {slot
              ? weeklyLabel(slot.displayWeekday, slot.displayLocalTime)
              : weeklyLabelOf(first?.startAt, timezone)}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {[
              slot ? `With ${slot.tutor.displayName}` : null,
              slot ? `${slot.durationMinutes} minutes` : null,
              first ? `starts ${lessonDateLabel(first.startAt, timezone)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <LessonDates hold={hold} timezone={timezone} />
        </div>
        <HeldFor expiresAt={hold.expiresAt} />
      </div>

      {hold.introductoryOffer || hold.offers?.length ? (
        <div className="flex flex-col gap-1 rounded-2xl bg-primary-subtle px-4 py-3">
          {hold.introductoryOffer ? (
            <>
              <p className="font-medium">
                {introductoryOfferTitle(hold.introductoryOffer)}
              </p>
              <p className="text-muted-foreground">
                The academy covers {money(hold.introductoryOffer.discountMinor)}.{' '}
                {prepaid
                  ? 'Your starting payment covers only the remaining prepaid lessons.'
                  : 'Free lessons never appear on your monthly bill.'}
              </p>
            </>
          ) : null}
          {/* Automatic offers already in the lesson prices (ADR-023). */}
          {hold.offers?.length ? (
            <>
              {hold.offers.map((offer) => (
                <p key={offer.offerType} className="font-medium">
                  {OFFER_COPY.applied(offer)}
                </p>
              ))}
              <p className="text-muted-foreground">{OFFER_COPY.appliedNote}</p>
            </>
          ) : null}
        </div>
      ) : null}

      {/* While the form is open the amount is settled; Change brings the choice back. */}
      {prepaid && !payment ? (
        <div className="flex flex-col gap-3">
          <p className="font-medium" id="starting-credit-label">
            How many lessons do you want to pay for now?
          </p>
          <RadioGroup
            value={chosen ?? ''}
            onValueChange={(value) => {
              setPicked(value as FirstCreditPurchaseOption);
              onChangePurchase(value as FirstCreditPurchaseOption);
            }}
            aria-labelledby="starting-credit-label"
            className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]"
          >
            {/* Without its slot the time can't be held again, so there is no choice left. */}
            {(slot || !selected ? hold.firstPurchaseOptions : [selected]).map(
              (option) => (
                <Label
                  key={option.option}
                  htmlFor={`purchase-${option.option}`}
                  className={cn(
                    'relative flex cursor-pointer flex-col items-start gap-1 rounded-2xl border bg-background p-4 transition-colors hover:border-primary/40',
                    'has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50',
                    option.option === chosen && 'border-primary ring-1 ring-primary',
                  )}
                >
                  <RadioGroupItem
                    value={option.option}
                    id={`purchase-${option.option}`}
                    disabled={busy !== null || !slot}
                    className="absolute top-4 right-4"
                  />
                  <span className="pr-7 font-medium">
                    {FIRST_PURCHASE_LABELS[option.option]}
                  </span>
                  <span className="text-xl font-semibold tracking-tight tabular-nums">
                    {money(option.chargeTodayMinor)}
                  </span>
                  <span className="text-xs leading-snug font-normal text-muted-foreground">
                    {option.lessonCount} lesson{option.lessonCount === 1 ? '' : 's'}
                    {option.nextLessonOutsidePurchase
                      ? ` · next payment before ${lessonDateLabel(option.nextLessonOutsidePurchase.startAt, timezone)}`
                      : ''}
                  </span>
                </Label>
              ),
            )}
          </RadioGroup>
        </div>
      ) : null}

      {prepaid && selected ? (
        <Summary
          dimmed={reholding}
          rows={[
            [
              `${selected.lessonCount} lesson${selected.lessonCount === 1 ? '' : 's'}`,
              money(selected.lessonsMinor),
            ],
            ...(selected.availableCreditAppliedMinor > 0
              ? [
                  [
                    'Credit you already have',
                    `−${money(selected.availableCreditAppliedMinor)}`,
                  ] as const,
                ]
              : []),
          ]}
          total={['Total due today', money(selected.chargeTodayMinor)]}
          note={
            selected.chargeTodayMinor === 0
              ? `Nothing to pay today: ${money(selected.availableCreditAppliedMinor)} of your credit covers these lessons.`
              : null
          }
        />
      ) : null}

      {!prepaid && terms ? (
        <Summary
          rows={
            terms.estimate.firstBillEstimateMinor > 0
              ? [
                  [
                    `First bill, for ${formatBillMonth(terms.estimate.firstBillMonth)} (estimate)`,
                    money(terms.estimate.firstBillEstimateMinor),
                  ],
                  ['Bill sent', formatBillDate(terms.estimate.firstBillIssueDate)],
                  ['Pay by', formatBillDate(terms.estimate.firstBillDueDate)],
                ]
              : []
          }
          total={['Total due today', money(0)]}
          note={
            terms.estimate.firstBillEstimateMinor > 0
              ? 'Nothing to pay today. You get one bill a month for the lessons you had.'
              : 'The lessons on your first bill are free.'
          }
        />
      ) : null}

      {prepaid && hold.lessonCreditTerms && !payment ? (
        <Disclosure icon={ShieldCheck} title={LESSON_CREDIT_SAFETY_COPY.title}>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>{LESSON_CREDIT_SAFETY_COPY.available}</li>
            <li>{LESSON_CREDIT_SAFETY_COPY.neverExpires}</li>
            <li>
              {LESSON_CREDIT_SAFETY_COPY.cancellation(
                hold.lessonCreditTerms.cancellationCutoffHours,
              )}
            </li>
            {hold.lessonCreditTerms.lateCancelAllowancePerMonth ? (
              <li>
                {LATE_CANCEL_ALLOWANCE_COPY.terms(
                  hold.lessonCreditTerms.lateCancelAllowancePerMonth,
                )}
              </li>
            ) : null}
            {hold.lessonCreditTerms.lateMovesCount ? (
              <li>{LATE_CANCEL_ALLOWANCE_COPY.moveTerms}</li>
            ) : null}
            <li>{LESSON_CREDIT_SAFETY_COPY.refund}</li>
            <li>{LESSON_CREDIT_SAFETY_COPY.promotion}</li>
          </ul>
        </Disclosure>
      ) : null}

      {payment ? (
        payment
      ) : prepaid ? (
        selected ? (
          <BookingCardOffer
            hold={hold}
            dueTodayMinor={dueTodayMinor}
            choices={cardChoices}
            disabled={busy !== null}
            onChange={onCardChoicesChange}
          />
        ) : null
      ) : terms ? (
        <>
          <BookingCardOffer
            hold={hold}
            dueTodayMinor={dueTodayMinor}
            choices={cardChoices}
            disabled={busy !== null}
            onChange={onCardChoicesChange}
          />
          <div className="flex flex-col gap-3">
            <p className="font-medium">Paying after your lessons</p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>
                Cancel at least {terms.cancellationCutoffHours} hours before a lesson
                {terms.lateCancellationBillable
                  ? '; later cancellations are billed.'
                  : '.'}
              </li>
              {terms.lateCancelAllowancePerMonth ? (
                <li>
                  {LATE_CANCEL_ALLOWANCE_COPY.terms(terms.lateCancelAllowancePerMonth)}
                </li>
              ) : null}
              {terms.lateMovesCount ? (
                <li>{LATE_CANCEL_ALLOWANCE_COPY.moveTerms}</li>
              ) : null}
              {terms.noShowBillable ? <li>Missed lessons are billed.</li> : null}
              <li>Bills are due {terms.dueWindowDays} days after they are sent.</li>
            </ul>
            <div className="flex items-start gap-2.5">
              <Checkbox
                id="pay-after-terms"
                className="mt-0.5"
                checked={acceptedTerms}
                aria-invalid={(termsMissing && !acceptedTerms) || undefined}
                aria-describedby={
                  termsMissing && !acceptedTerms ? 'pay-after-terms-error' : undefined
                }
                onCheckedChange={(checked) => onAcceptTerms(checked === true)}
              />
              <div>
                <Label htmlFor="pay-after-terms" className="leading-snug font-normal">
                  I agree to pay monthly for the lessons above on these terms.
                </Label>
                {termsMissing && !acceptedTerms ? (
                  <p
                    id="pay-after-terms-error"
                    role="alert"
                    className="mt-1 text-destructive"
                  >
                    Tick this box to book.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        </>
      ) : null}

      {!payment && (prepaid ? selected : terms) ? (
        <div className="flex flex-col gap-3 border-t border-border pt-5">
          {paymentReturned === 'cancelled' ? (
            <p role="status" className="text-muted-foreground">
              Payment was not completed. Your time is still held.
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row-reverse sm:items-center">
            <Button size="lg" disabled={busy !== null} onClick={() => confirm(addCard)}>
              {busy !== null ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : null}
              {buttonLabel}
            </Button>
            {addCard ? (
              <Button
                size="lg"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => confirm(false)}
              >
                Book without a card
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {hold.nextOffer && !payment ? <NextOfferPrompt offer={hold.nextOffer} /> : null}
    </div>
  );
}

function BookingConfirmed({
  hold,
  timezone,
  homePath,
  fromSignup,
  onBookAnother,
  payment,
}: BookingReviewProps) {
  return (
    <div className={cn(BOOKING_CARD, 'flex flex-col gap-6')}>
      <div className="flex items-start gap-4">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary"
        >
          <CheckCircle2 className="size-5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-xl font-semibold tracking-tight">Booking confirmed</h3>
          <p className="mt-1 text-muted-foreground">
            {hold.classroom?.status === 'ready'
              ? 'The classroom is ready.'
              : 'We are setting up the classroom. You will get a notification when it is ready.'}
          </p>
          <p className="mt-3 font-medium">
            {weeklyLabelOf(hold.lessons[0]?.startAt, timezone)}
          </p>
          <LessonDates hold={hold} timezone={timezone} />
        </div>
      </div>
      {payment}
      {hold.nextOffer && onBookAnother ? (
        <NextOfferPrompt
          offer={hold.nextOffer}
          action={
            <Button size="sm" onClick={onBookAnother}>
              Book another class
            </Button>
          }
        />
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {hold.classroom?.channelId ? (
          <Button asChild>
            <Link href={`${homePath}/s/${encodeURIComponent(hold.classroom.channelId)}`}>
              Open classroom
            </Link>
          </Button>
        ) : null}
        {fromSignup ? (
          <Button asChild variant="outline">
            <Link href={homePath}>Continue to home</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** What it comes to, line by line, with the total last. */
function Summary({
  rows,
  total,
  note,
  dimmed = false,
}: {
  rows: ReadonlyArray<readonly [label: string, value: string]>;
  total: readonly [label: string, value: string];
  note?: string | null;
  dimmed?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-border px-4 py-1 transition-opacity',
        dimmed && 'opacity-50',
      )}
    >
      <dl>
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="shrink-0 tabular-nums">{value}</dd>
          </div>
        ))}
        <div
          className={cn(
            'flex items-baseline justify-between gap-4 py-3 text-base font-semibold',
            rows.length > 0 && 'border-t border-border',
          )}
        >
          <dt>{total[0]}</dt>
          <dd className="shrink-0 tabular-nums">{total[1]}</dd>
        </div>
      </dl>
      {note ? <p className="pb-3 text-muted-foreground">{note}</p> : null}
    </div>
  );
}

/** Detail that is there when asked for. */
function Disclosure({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <details className="group rounded-2xl border border-border px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 font-medium [&::-webkit-details-marker]:hidden">
        <Icon className="size-4 shrink-0 text-primary" />
        <span className="flex-1">{title}</span>
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

/** How long the time stays theirs. A timer, so it is not read out every second. */
function HeldFor({ expiresAt }: { expiresAt: string }) {
  const remaining = useRemainingTime(expiresAt);
  return (
    <p className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-xs text-muted-foreground">
      <Clock className="size-3.5" aria-hidden />
      Held for you
      <span role="timer" className="font-medium text-foreground tabular-nums">
        {remaining}
      </span>
    </p>
  );
}

function useRemainingTime(expiresAt: string) {
  const remaining = React.useCallback(
    () => Math.max(0, Date.parse(expiresAt) - Date.now()),
    [expiresAt],
  );
  const [milliseconds, setMilliseconds] = React.useState(remaining);

  React.useEffect(() => {
    setMilliseconds(remaining());
    const timer = window.setInterval(() => setMilliseconds(remaining()), 1_000);
    return () => window.clearInterval(timer);
  }, [remaining]);

  const totalSeconds = Math.ceil(milliseconds / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function LessonDates({ hold, timezone }: { hold: BookingHoldVM; timezone: string }) {
  if (!hold.lessons.length) return null;
  return (
    <details className="group mt-2">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        Upcoming lessons
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
        {hold.lessons.slice(0, 8).map((lesson) => (
          <li
            key={lesson.startAt}
            className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1"
          >
            <CalendarCheck className="size-3 text-muted-foreground" aria-hidden />
            {lessonDateLabel(lesson.startAt, timezone)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function introductoryOfferTitle(offer: NonNullable<BookingHoldVM['introductoryOffer']>) {
  if (offer.type === 'first_week_free')
    return (offer.freeLessonCount ?? 1) > 1
      ? `Your first week is free (${offer.freeLessonCount} lessons)`
      : 'Your first week is free';
  return 'Your first lesson is free';
}

/** The saving one more weekly class reaches. */
function NextOfferPrompt({
  offer,
  action,
}: {
  offer: NonNullable<BookingHoldVM['nextOffer']>;
  action?: React.ReactNode;
}) {
  const copy = OFFER_COPY.next(offer);
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-primary-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-medium">{copy.title}</p>
        <p className="text-muted-foreground">{copy.detail}</p>
      </div>
      {action}
    </div>
  );
}
