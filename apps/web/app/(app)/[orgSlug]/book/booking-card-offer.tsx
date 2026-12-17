import {
  AUTOPAY_CONSENT_TEXT,
  BOOKING_CARD_COPY,
  type BookingHoldVM,
} from '@iconicedu/shared-types';
import { Checkbox, Label } from '@iconicedu/ui-web';

/** Nothing to pay today and no card saved: booking asks for one to keep for later. */
export function asksForCard(hold: BookingHoldVM, dueTodayMinor: number) {
  return Boolean(hold.cardOffer && !hold.cardOffer.savedCard && dueTodayMinor === 0);
}

/**
 * Asks for a card when a booking costs nothing today, and offers autopay. It
 * shows nothing when the academy takes no card payments or autopay is already on.
 */
export function BookingCardOffer({
  hold,
  dueTodayMinor,
  autopay,
  disabled,
  onAutopayChange,
}: {
  hold: BookingHoldVM;
  dueTodayMinor: number;
  autopay: boolean;
  disabled: boolean;
  onAutopayChange: (autopay: boolean) => void;
}) {
  const offer = hold.cardOffer;
  if (!offer || offer.autopay) return null;
  const askForCard = asksForCard(hold, dueTodayMinor);
  const freeLessons = hold.introductoryOffer
    ? (hold.introductoryOffer.freeLessonCount ?? 1)
    : 0;
  const last4 = offer.savedCard?.last4;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-3">
      {askForCard ? (
        <div className="flex flex-col gap-1">
          <p className="font-medium">{BOOKING_CARD_COPY.title}</p>
          <p>
            {BOOKING_CARD_COPY.noChargeToday}
            {freeLessons ? ` ${BOOKING_CARD_COPY.freeLessons(freeLessons)}` : ''}
          </p>
          <p className="text-xs text-muted-foreground">
            {BOOKING_CARD_COPY.onlyWithAutopay}
          </p>
        </div>
      ) : null}
      <div className="flex items-start gap-2">
        <Checkbox
          id="booking-autopay"
          aria-describedby="booking-autopay-terms"
          checked={autopay}
          disabled={disabled}
          onCheckedChange={(checked) => onAutopayChange(checked === true)}
        />
        <div className="flex flex-col gap-1">
          <Label htmlFor="booking-autopay" className="font-normal">
            {BOOKING_CARD_COPY.autopayLabel}
          </Label>
          <p id="booking-autopay-terms" className="text-xs text-muted-foreground">
            {AUTOPAY_CONSENT_TEXT}
            {dueTodayMinor > 0
              ? ' This saves the card you pay with.'
              : last4
                ? ` Uses your card ending ${last4}.`
                : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
