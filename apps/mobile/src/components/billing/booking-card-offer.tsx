import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  BOOKING_CARD_COPY,
  type BookingHoldVM,
} from '@iconicedu/shared-types';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

/** Nothing to pay today and no card saved: booking asks for one to keep for later. */
export function asksForCard(hold: BookingHoldVM, dueTodayMinor: number) {
  return Boolean(hold.cardOffer && !hold.cardOffer.savedCard && dueTodayMinor === 0);
}

/**
 * Asks for a card when a booking costs nothing today, and offers autopay (same as
 * web). Nothing shows without card payments or once autopay is on.
 */
export function BookingCardOffer({
  hold,
  dueTodayMinor,
  autopay,
  disabled,
  onAutopayChange,
  s,
}: {
  hold: BookingHoldVM;
  dueTodayMinor: number;
  autopay: boolean;
  disabled: boolean;
  onAutopayChange: (autopay: boolean) => void;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const offer = hold.cardOffer;
  if (!offer || offer.autopay) return null;
  const freeLessons = hold.introductoryOffer
    ? (hold.introductoryOffer.freeLessonCount ?? 1)
    : 0;
  const last4 = offer.savedCard?.last4;
  return (
    <View style={s.card}>
      {asksForCard(hold, dueTodayMinor) && (
        <>
          <Text style={s.title}>{BOOKING_CARD_COPY.title}</Text>
          <Text style={s.body}>
            {BOOKING_CARD_COPY.noChargeToday}
            {freeLessons ? ` ${BOOKING_CARD_COPY.freeLessons(freeLessons)}` : ''}
          </Text>
          <Text style={s.muted}>{BOOKING_CARD_COPY.onlyWithAutopay}</Text>
        </>
      )}
      <TouchableOpacity
        accessibilityRole="checkbox"
        accessibilityState={{ checked: autopay, disabled }}
        accessibilityLabel={`${BOOKING_CARD_COPY.autopayLabel}. ${AUTOPAY_CONSENT_TEXT}`}
        disabled={disabled}
        onPress={() => onAutopayChange(!autopay)}
        style={[s.chip, autopay && s.chipSelected, { borderRadius: 12 }]}
      >
        <Text style={s.chipText}>
          {autopay ? '☑ ' : '☐ '}
          {BOOKING_CARD_COPY.autopayLabel}
        </Text>
      </TouchableOpacity>
      <Text style={s.muted}>
        {AUTOPAY_CONSENT_TEXT}
        {dueTodayMinor > 0
          ? ' This saves the card you pay with.'
          : last4
            ? ` Uses your card ending ${last4}.`
            : ''}
      </Text>
    </View>
  );
}
