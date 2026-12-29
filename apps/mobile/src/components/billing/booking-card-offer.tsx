import React from 'react';
import { Text } from 'react-native';
import {
  BOOKING_CARD_COPY,
  bookingCheckoutCardOffer,
  type BookingHoldVM,
  type CheckoutCardChoices,
} from '@iconicedu/shared-types';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { CheckoutCardOptions } from './checkout-card-options';

/** Nothing to pay today and no card saved: booking asks for one to keep for later. */
export function asksForCard(hold: BookingHoldVM, dueTodayMinor: number) {
  return Boolean(hold.cardOffer && !hold.cardOffer.savedCard && dueTodayMinor === 0);
}

/**
 * Keeping the card, autopay and auto-reload while booking (same as web); asks for a
 * card when the booking costs nothing today.
 */
export function BookingCardOffer({
  hold,
  dueTodayMinor,
  choices,
  disabled,
  onChange,
  s,
}: {
  hold: BookingHoldVM;
  dueTodayMinor: number;
  choices: CheckoutCardChoices;
  disabled: boolean;
  onChange: (choices: CheckoutCardChoices) => void;
  s: ReturnType<typeof makeBillingStyles>;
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
      s={s}
    >
      {asksForCard(hold, dueTodayMinor) ? (
        <>
          <Text style={s.title}>{BOOKING_CARD_COPY.title}</Text>
          <Text style={s.body}>
            {BOOKING_CARD_COPY.noChargeToday}
            {freeLessons ? ` ${BOOKING_CARD_COPY.freeLessons(freeLessons)}` : ''}
          </Text>
          <Text style={s.muted}>{BOOKING_CARD_COPY.onlyWithAutopay}</Text>
        </>
      ) : undefined}
    </CheckoutCardOptions>
  );
}
