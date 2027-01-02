import React from 'react';
import { Text, View } from 'react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  changeCheckoutCardChoice,
  CHECKOUT_CARD_COPY,
  type CheckoutCardChoices,
  type CheckoutCardOffer,
} from '@iconicedu/shared-types';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';
import { TickBox } from './tick-box';

/**
 * What paying also sets up (same as web): keeping the card, autopay and auto-reload,
 * each ticked to start with and with its full terms. Nothing shows once it is all on.
 */
export function CheckoutCardOptions({
  offer,
  choices,
  onChange,
  currency,
  disabled,
  paying,
  children,
  s,
}: {
  offer: CheckoutCardOffer | null;
  choices: CheckoutCardChoices;
  onChange: (choices: CheckoutCardChoices) => void;
  currency: string;
  disabled: boolean;
  /** Money is paid now, with a card that can be kept; else a card is saved on its own. */
  paying: boolean;
  /** Replaces the heading when a card is asked for with nothing to pay. */
  children?: React.ReactNode;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  if (!offer) return null;
  const offerSave = paying && !offer.savedCard;
  if (!offerSave && !offer.autopay && !offer.autoReload) return null;

  const row = (key: keyof CheckoutCardChoices, label: string, terms: string) => (
    <TickBox
      checked={choices[key]}
      label={label}
      terms={terms}
      disabled={disabled}
      onPress={() => onChange(changeCheckoutCardChoice(choices, key, !choices[key]))}
    />
  );

  const last4 = offer.savedCard?.last4;
  const usedCard = !offer.savedCard
    ? null
    : paying
      ? CHECKOUT_CARD_COPY.usesPaidCard
      : last4
        ? CHECKOUT_CARD_COPY.usesSavedCard(last4)
        : null;
  return (
    <View style={s.card}>
      {children ?? <Text style={s.title}>{CHECKOUT_CARD_COPY.title}</Text>}
      <Text style={s.muted}>{CHECKOUT_CARD_COPY.optOut}</Text>
      {offerSave &&
        row('saveCard', CHECKOUT_CARD_COPY.saveCard, CHECKOUT_CARD_COPY.saveCardNote)}
      {offer.autopay && row('autopay', CHECKOUT_CARD_COPY.autopay, AUTOPAY_CONSENT_TEXT)}
      {offer.autoReload &&
        row(
          'autoReload',
          CHECKOUT_CARD_COPY.autoReload,
          `${autoReloadConsentText({ currency, ...offer.autoReload })} ${CHECKOUT_CARD_COPY.autoReloadWait}`,
        )}
      {usedCard && <Text style={s.muted}>{usedCard}</Text>}
    </View>
  );
}
