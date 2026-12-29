import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ShieldCheck,
} from 'lucide-react-native';
import {
  FIRST_PURCHASE_LABELS,
  LATE_CANCEL_ALLOWANCE_COPY,
  LESSON_CREDIT_SAFETY_COPY,
  OFFER_COPY,
  type BookingHoldVM,
  type CheckoutCardChoices,
  type FirstCreditPurchaseOption,
  type WeeklySlotVM,
} from '@iconicedu/shared-types';
import {
  everyWeekLabel,
  formatMinor,
  lessonDateLabel,
} from '@/lib/billing/billing-format';
import type { BookingStyles } from '@/lib/billing/booking-screen-styles';
import { useTheme } from '@/providers/theme-provider';
import { asksForCard, BookingCardOffer } from './booking-card-offer';
import { OpenStep, RadioMark } from './booking-steps';
import { TickBox } from './tick-box';

/** What the family says yes to when paying after lessons (same as web). */
export const PAY_AFTER_AGREEMENT =
  'I agree to pay monthly for the lessons above on these terms.';

/**
 * `checking`: the payment page closed and the app doesn't know yet whether they paid.
 * `paid`: the payment went through and the booking is being confirmed.
 */
export type BookingPayment = 'none' | 'checking' | 'paid';

/** "January 2027" from the API's "2027-01". */
function billMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const billDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

const lessonsLabel = (count: number) => `${count} lesson${count === 1 ? '' : 's'}`;

/**
 * The held time: what is booked, what it costs today, and one button. Paying ahead
 * chooses how many lessons to pay for; paying after shows the first bill instead.
 */
export function BookingReview({
  hold,
  slot,
  timezone,
  busy,
  canPay,
  payment,
  acceptedTerms,
  onAcceptTerms,
  cardChoices,
  onCardChoicesChange,
  onChangePurchase,
  onConfirmPayAfter,
  onPay,
  onChooseAnother,
  s,
}: {
  hold: BookingHoldVM;
  /** Null for a booking opened from a link, which can't be held again. */
  slot: WeeklySlotVM | null;
  timezone: string;
  busy: boolean;
  /** Whether a payment or card page can be opened. */
  canPay: boolean;
  payment: BookingPayment;
  acceptedTerms: boolean;
  onAcceptTerms: (accepted: boolean) => void;
  cardChoices: CheckoutCardChoices;
  onCardChoicesChange: (choices: CheckoutCardChoices) => void;
  onChangePurchase: (option: FirstCreditPurchaseOption) => void;
  /** `withCard`: go on to save a card once the booking is confirmed. */
  onConfirmPayAfter: (withCard: boolean) => void;
  onPay: (withCard: boolean) => void;
  onChooseAnother: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [termsMissing, setTermsMissing] = useState(false);
  // The choice shows at once; the API then holds the time again with it.
  const [picked, setPicked] = useState<FirstCreditPurchaseOption | null>(null);
  useEffect(() => {
    if (!busy) setPicked(null);
  }, [busy]);

  const money = (minor: number) => formatMinor(minor, hold.currency);
  const chosen = picked ?? hold.selectedFirstPurchase;
  const selected = hold.firstPurchaseOptions.find((option) => option.option === chosen);
  const prepaid = hold.paymentOption === 'lesson_credit';
  const dueTodayMinor = prepaid ? (selected?.chargeTodayMinor ?? 0) : 0;
  const addCard = canPay && asksForCard(hold, dueTodayMinor);
  const terms = hold.payAfterTerms;
  const first = hold.lessons[0];
  const intro = hold.introductoryOffer;
  const blocked = busy || (dueTodayMinor > 0 && !canPay);

  const confirm = (withCard: boolean) => {
    if (prepaid) return onPay(withCard);
    if (!acceptedTerms) return setTermsMissing(true);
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

  const cardOffer = (
    <BookingCardOffer
      hold={hold}
      dueTodayMinor={dueTodayMinor}
      choices={cardChoices}
      disabled={busy}
      onChange={onCardChoicesChange}
      s={s}
    />
  );

  return (
    <>
      <OpenStep title="Review and book" testID="booking-review" s={s}>
        <HeldFor expiresAt={hold.expiresAt} s={s} />
        <View style={s.group}>
          <Text style={s.weekly}>
            {first ? everyWeekLabel(first.startAt, timezone) : 'Your weekly time'}
          </Text>
          <Text style={s.muted}>
            {[
              slot ? `With ${slot.tutor.displayName}` : null,
              slot ? `${slot.durationMinutes} minutes` : null,
              first ? `starts ${lessonDateLabel(first.startAt, timezone)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        <LessonDates hold={hold} timezone={timezone} s={s} />
        {intro || hold.offers?.length ? (
          <View style={s.offerNote}>
            {intro ? (
              <>
                <Text style={s.title}>{introTitle(intro)}</Text>
                <Text style={s.muted}>
                  The academy covers {money(intro.discountMinor)}.{' '}
                  {prepaid
                    ? 'Your starting payment covers only the remaining prepaid lessons.'
                    : 'Free lessons never appear on your monthly bill.'}
                </Text>
              </>
            ) : null}
            {hold.offers?.length ? (
              <>
                {hold.offers.map((offer) => (
                  <Text key={offer.offerType} style={s.title}>
                    {OFFER_COPY.applied(offer)}
                  </Text>
                ))}
                <Text style={s.muted}>{OFFER_COPY.appliedNote}</Text>
              </>
            ) : null}
          </View>
        ) : null}
      </OpenStep>

      {prepaid && selected ? (
        <View style={s.card}>
          <Text style={s.title}>How many lessons do you want to pay for now?</Text>
          <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
            {(slot ? hold.firstPurchaseOptions : [selected]).map((option) => {
              const on = option.option === chosen;
              const label = FIRST_PURCHASE_LABELS[option.option];
              const detail = `${lessonsLabel(option.lessonCount)}${
                option.nextLessonOutsidePurchase
                  ? ` · next payment before ${lessonDateLabel(option.nextLessonOutsidePurchase.startAt, timezone)}`
                  : ''
              }`;
              const locked = busy || !slot;
              return (
                <TouchableOpacity
                  key={option.option}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: locked }}
                  accessibilityLabel={`${label}, ${money(option.chargeTodayMinor)}, ${detail}`}
                  disabled={locked}
                  onPress={() => {
                    if (on) return;
                    setPicked(option.option);
                    onChangePurchase(option.option);
                  }}
                  style={[s.option, on && s.optionSelected]}
                >
                  <View style={s.optionBody}>
                    <Text style={s.optionTitle}>{label}</Text>
                    <Text style={s.muted}>{detail}</Text>
                  </View>
                  <Text style={s.optionPrice}>{money(option.chargeTodayMinor)}</Text>
                  <RadioMark on={on} s={s} />
                </TouchableOpacity>
              );
            })}
          </View>
          <Summary
            dimmed={picked !== null}
            rows={[
              [lessonsLabel(selected.lessonCount), money(selected.lessonsMinor)],
              ...(selected.availableCreditAppliedMinor > 0
                ? [
                    [
                      'Credit you already have',
                      `−${money(selected.availableCreditAppliedMinor)}`,
                    ] as const,
                  ]
                : []),
            ]}
            total={money(selected.chargeTodayMinor)}
            note={
              selected.chargeTodayMinor === 0
                ? `Nothing to pay today: ${money(selected.availableCreditAppliedMinor)} of your credit covers these lessons.`
                : null
            }
            s={s}
          />
        </View>
      ) : null}

      {!prepaid && terms ? (
        <View style={s.card}>
          <Text style={s.title}>Paying after your lessons</Text>
          <Summary
            rows={
              terms.estimate.firstBillEstimateMinor > 0
                ? [
                    [
                      `First bill, for ${billMonth(terms.estimate.firstBillMonth)} (estimate)`,
                      money(terms.estimate.firstBillEstimateMinor),
                    ],
                    ['Bill sent', billDate(terms.estimate.firstBillIssueDate)],
                    ['Pay by', billDate(terms.estimate.firstBillDueDate)],
                  ]
                : []
            }
            total={money(0)}
            note={
              terms.estimate.firstBillEstimateMinor > 0
                ? 'Nothing to pay today. You get one bill a month for the lessons you had.'
                : 'The lessons on your first bill are free.'
            }
            s={s}
          />
        </View>
      ) : null}

      {prepaid && hold.lessonCreditTerms ? (
        <Protections terms={hold.lessonCreditTerms} s={s} />
      ) : null}

      {prepaid ? (selected ? cardOffer : null) : terms ? cardOffer : null}

      {!prepaid && terms ? (
        <View style={s.card}>
          <Text style={s.title}>The terms</Text>
          <Bullets
            lines={[
              `Cancel at least ${terms.cancellationCutoffHours} hours before a lesson${
                terms.lateCancellationBillable ? '; later cancellations are billed.' : '.'
              }`,
              terms.lateCancelAllowancePerMonth
                ? LATE_CANCEL_ALLOWANCE_COPY.terms(terms.lateCancelAllowancePerMonth)
                : null,
              terms.lateMovesCount ? LATE_CANCEL_ALLOWANCE_COPY.moveTerms : null,
              terms.noShowBillable ? 'Missed lessons are billed.' : null,
              `Bills are due ${terms.dueWindowDays} days after they are sent.`,
            ]}
            s={s}
          />
          <TickBox
            checked={acceptedTerms}
            label={PAY_AFTER_AGREEMENT}
            disabled={busy}
            onPress={() => {
              setTermsMissing(false);
              onAcceptTerms(!acceptedTerms);
            }}
          />
        </View>
      ) : null}

      {payment === 'checking' ? (
        <View style={[s.card, s.inline]}>
          <ActivityIndicator color={colors.primary} />
          <View style={[s.grow, s.group]} accessibilityLiveRegion="polite">
            <Text style={s.title}>Checking for your payment</Text>
            <Text style={s.muted}>
              If you paid, please don’t pay again: this screen updates by itself. If you
              closed the page before paying, your time is still held.
            </Text>
          </View>
        </View>
      ) : null}

      {(prepaid ? selected : terms) ? (
        <View style={{ gap: 10 }}>
          {termsMissing && !acceptedTerms ? (
            <Text accessibilityRole="alert" style={[s.error, { textAlign: 'center' }]}>
              Tick the box above to book.
            </Text>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy }}
            disabled={blocked}
            onPress={() => confirm(addCard)}
            style={[s.button, blocked && s.disabled]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.actionForeground} />
            ) : null}
            <Text style={s.buttonText}>{buttonLabel}</Text>
          </TouchableOpacity>
          {addCard ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => confirm(false)}
              style={[s.secondaryButton, busy && s.disabled]}
            >
              <Text style={s.secondaryButtonText}>Book without a card</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      {slot ? null : (
        <TouchableOpacity
          accessibilityRole="button"
          disabled={busy}
          onPress={onChooseAnother}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>Choose another time</Text>
        </TouchableOpacity>
      )}
      {hold.nextOffer ? <NextOffer offer={hold.nextOffer} s={s} /> : null}
    </>
  );
}

/** Paid, and waiting for the booking. When that takes long, it says what to do. */
export function ConfirmingPayment({
  onBilling,
  slowAfterMs = 60_000,
  s,
}: {
  onBilling: () => void;
  slowAfterMs?: number;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), slowAfterMs);
    return () => clearTimeout(timer);
  }, [slowAfterMs]);
  return (
    <View style={s.card} accessibilityLiveRegion="polite">
      <View style={s.inline}>
        {slow ? (
          <Clock size={20} color={colors.warning} />
        ) : (
          <ActivityIndicator color={colors.primary} />
        )}
        <Text style={[s.title, s.grow]}>
          {slow ? 'This is taking longer than usual' : 'Confirming your payment…'}
        </Text>
      </View>
      <Text style={s.muted}>
        {slow
          ? 'You’ve paid, so please don’t pay again. We’re still checking, and this screen will update by itself. You can also leave: your payment will show in Billing once it is confirmed.'
          : 'You can leave this screen; your booking will be confirmed when the payment is.'}
      </Text>
      {slow ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={onBilling}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>Go to Billing</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** A hold that no longer stands. */
export function BookingEnded({
  hold,
  busy,
  onChooseAnother,
  s,
}: {
  hold: BookingHoldVM;
  busy: boolean;
  onChooseAnother: () => void;
  s: BookingStyles;
}) {
  return (
    <View style={s.card}>
      <Text style={s.stepTitle}>This time is no longer held</Text>
      <Text style={s.muted}>
        {hold.replacementBooking
          ? 'Your payment was added as family credit. Choose another time or request a refund from Billing.'
          : hold.approvedRebooking
            ? 'Pay-after booking was approved. Choose another time to review and confirm.'
            : 'Check Billing if you already paid.'}
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onChooseAnother}
        style={[s.button, busy && s.disabled]}
      >
        <Text style={s.buttonText}>Choose another time</Text>
      </TouchableOpacity>
    </View>
  );
}

export function BookingConfirmed({
  hold,
  timezone,
  busy,
  onOpenClassroom,
  onBookAnother,
  onHome,
  s,
}: {
  hold: BookingHoldVM;
  timezone: string;
  busy: boolean;
  onOpenClassroom: (channelId: string) => void;
  onBookAnother: () => void;
  /** Only when booking is part of signing up. */
  onHome?: () => void;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const channelId = hold.classroom?.channelId;
  const first = hold.lessons[0];
  return (
    <View style={s.card}>
      <View style={s.doneBadge}>
        <CheckCircle2 size={24} color={colors.primary} />
      </View>
      <View style={s.group}>
        <Text accessibilityRole="header" style={s.stepTitle}>
          Booking confirmed
        </Text>
        <Text style={s.muted}>
          {hold.classroom?.status === 'ready'
            ? 'Your classroom is ready.'
            : 'We are setting up your classroom. It appears in Spaces shortly.'}
        </Text>
      </View>
      {first ? (
        <Text style={s.title}>{everyWeekLabel(first.startAt, timezone)}</Text>
      ) : null}
      <LessonDates hold={hold} timezone={timezone} s={s} />
      {hold.nextOffer ? (
        <NextOffer offer={hold.nextOffer} s={s}>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={busy}
            onPress={onBookAnother}
            style={s.secondaryButton}
          >
            <Text style={s.secondaryButtonText}>Book another class</Text>
          </TouchableOpacity>
        </NextOffer>
      ) : null}
      {channelId ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => onOpenClassroom(channelId)}
          style={s.button}
        >
          <Text style={s.buttonText}>Open classroom</Text>
        </TouchableOpacity>
      ) : null}
      {onHome ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={onHome}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>Continue to home</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** What it comes to, line by line, with the total last. */
function Summary({
  rows,
  total,
  note,
  dimmed = false,
  s,
}: {
  rows: ReadonlyArray<readonly [label: string, value: string]>;
  total: string;
  note: string | null;
  dimmed?: boolean;
  s: BookingStyles;
}) {
  return (
    <View style={[{ gap: 10 }, dimmed && s.disabled]}>
      {rows.map(([label, value]) => (
        <View key={label} style={s.row}>
          <Text style={s.summaryLabel}>{label}</Text>
          <Text style={s.summaryValue}>{value}</Text>
        </View>
      ))}
      {rows.length ? <View style={s.divider} /> : null}
      <View style={s.row}>
        <Text style={s.total}>Total due today</Text>
        <Text style={s.total}>{total}</Text>
      </View>
      {note ? <Text style={s.muted}>{note}</Text> : null}
    </View>
  );
}

function Bullets({
  lines,
  s,
}: {
  lines: ReadonlyArray<string | null>;
  s: BookingStyles;
}) {
  return (
    <View style={{ gap: 6 }}>
      {lines.map((line) =>
        line ? (
          <View key={line} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={s.muted}>•</Text>
            <Text style={[s.muted, s.grow]}>{line}</Text>
          </View>
        ) : null,
      )}
    </View>
  );
}

function Protections({
  terms,
  s,
}: {
  terms: NonNullable<BookingHoldVM['lessonCreditTerms']>;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <View style={s.card}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={12}
        onPress={() => setOpen((value) => !value)}
        style={s.inline}
      >
        <ShieldCheck size={20} color={colors.primary} />
        <Text style={[s.title, s.grow]}>{LESSON_CREDIT_SAFETY_COPY.title}</Text>
        <Chevron size={18} color={colors.textMuted} />
      </TouchableOpacity>
      {open ? (
        <Bullets
          lines={[
            LESSON_CREDIT_SAFETY_COPY.available,
            LESSON_CREDIT_SAFETY_COPY.neverExpires,
            LESSON_CREDIT_SAFETY_COPY.cancellation(terms.cancellationCutoffHours),
            terms.lateCancelAllowancePerMonth
              ? LATE_CANCEL_ALLOWANCE_COPY.terms(terms.lateCancelAllowancePerMonth)
              : null,
            terms.lateMovesCount ? LATE_CANCEL_ALLOWANCE_COPY.moveTerms : null,
            LESSON_CREDIT_SAFETY_COPY.refund,
            LESSON_CREDIT_SAFETY_COPY.promotion,
          ]}
          s={s}
        />
      ) : null}
    </View>
  );
}

function LessonDates({
  hold,
  timezone,
  s,
}: {
  hold: BookingHoldVM;
  timezone: string;
  s: BookingStyles;
}) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (!hold.lessons.length) return null;
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <View style={{ gap: 10 }}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={12}
        onPress={() => setOpen((value) => !value)}
        style={[s.inline, { alignSelf: 'flex-start', gap: 4 }]}
      >
        <Text style={s.muted}>Upcoming lessons</Text>
        <Chevron size={16} color={colors.textMuted} />
      </TouchableOpacity>
      {open ? (
        <View style={s.chips}>
          {hold.lessons.slice(0, 8).map((lesson) => (
            <View key={lesson.startAt} style={s.date}>
              <Text style={s.dateText}>{lessonDateLabel(lesson.startAt, timezone)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** How long the time stays theirs. */
function HeldFor({ expiresAt, s }: { expiresAt: string; s: BookingStyles }) {
  const { colors } = useTheme();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1_000));
  return (
    <View style={s.held}>
      <Clock size={14} color={colors.textMuted} />
      <Text style={s.heldText}>
        Held for you{' '}
        <Text style={s.heldTime}>
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </Text>
      </Text>
    </View>
  );
}

function introTitle(offer: NonNullable<BookingHoldVM['introductoryOffer']>) {
  if (offer.type !== 'first_week_free') return 'Your first lesson is free';
  return (offer.freeLessonCount ?? 1) > 1
    ? `Your first week is free (${offer.freeLessonCount} lessons)`
    : 'Your first week is free';
}

/** The saving one more weekly class reaches. */
function NextOffer({
  offer,
  children,
  s,
}: {
  offer: NonNullable<BookingHoldVM['nextOffer']>;
  children?: React.ReactNode;
  s: BookingStyles;
}) {
  const copy = OFFER_COPY.next(offer);
  return (
    <View style={s.offerNote}>
      <Text style={s.title}>{copy.title}</Text>
      <Text style={s.muted}>{copy.detail}</Text>
      {children}
    </View>
  );
}
