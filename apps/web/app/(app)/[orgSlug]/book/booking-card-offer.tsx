import {
  BOOKING_CARD_COPY,
  bookingCheckoutCardOffer,
  type BookingHoldVM,
  type CheckoutCardChoices,
} from '@iconicedu/shared-types';
import { CheckoutCardOptions } from '@iconicedu/web/components/payments/checkout-card-options';

/** Nothing to pay today and no card saved: booking asks for one to keep for later. */
export function asksForCard(hold: BookingHoldVM, dueTodayMinor: number) {
  return Boolean(hold.cardOffer && !hold.cardOffer.savedCard && dueTodayMinor === 0);
}

/**
 * Keeping the card, autopay and auto-reload, all ticked to start with; asks for a
 * card when the booking costs nothing today. Shows nothing when the academy takes no
 * card payments or everything is already on.
 */
export function BookingCardOffer({
  hold,
  dueTodayMinor,
  choices,
  disabled,
  onChange,
}: {
  hold: BookingHoldVM;
  dueTodayMinor: number;
  choices: CheckoutCardChoices;
  disabled: boolean;
  onChange: (choices: CheckoutCardChoices) => void;
}) {
  const freeLessons = hold.introductoryOffer
    ? (hold.introductoryOffer.freeLessonCount ?? 1)
    : 0;
  return (
    <CheckoutCardOptions
      offer={bookingCheckoutCardOffer(hold)}
      choices={choices}
      onChange={onChange}
      currency={hold.currency}
      disabled={disabled}
      paying={dueTodayMinor > 0}
    >
      {asksForCard(hold, dueTodayMinor) ? (
        <>
          <p className="font-medium">{BOOKING_CARD_COPY.title}</p>
          <p>
            {BOOKING_CARD_COPY.noChargeToday}
            {freeLessons ? ` ${BOOKING_CARD_COPY.freeLessons(freeLessons)}` : ''}
          </p>
          <p className="text-xs text-muted-foreground">
            {BOOKING_CARD_COPY.onlyWithAutopay}
          </p>
        </>
      ) : undefined}
    </CheckoutCardOptions>
  );
}
