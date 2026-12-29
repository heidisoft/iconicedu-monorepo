'use client';

import * as React from 'react';
import {
  AUTOPAY_CONSENT_TEXT,
  autoReloadConsentText,
  changeCheckoutCardChoice,
  CHECKOUT_CARD_COPY,
  type CheckoutCardChoices,
  type CheckoutCardOffer,
} from '@iconicedu/shared-types';
import { Checkbox, Label } from '@iconicedu/ui-web';

/**
 * What paying also sets up: keeping the card, autopay and auto-reload. Each starts
 * ticked with its full terms beside it, and unticking is all it takes to say no.
 * Shows nothing once everything offered is already on.
 */
export function CheckoutCardOptions({
  offer,
  choices,
  onChange,
  currency,
  disabled = false,
  paying,
  children,
}: {
  offer: CheckoutCardOffer | null;
  choices: CheckoutCardChoices;
  onChange: (choices: CheckoutCardChoices) => void;
  currency: string;
  disabled?: boolean;
  /** Money is paid now, with a card that can be kept; else a card is saved on its own. */
  paying: boolean;
  /** Replaces the heading when a card is asked for with nothing to pay. */
  children?: React.ReactNode;
}) {
  const id = React.useId();
  if (!offer) return null;
  const offerSave = paying && !offer.savedCard;
  if (!offerSave && !offer.autopay && !offer.autoReload) return null;

  const row = (key: keyof CheckoutCardChoices, label: string, terms: React.ReactNode) => (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={`${id}-${key}`}
        className="mt-0.5"
        aria-describedby={`${id}-${key}-terms`}
        checked={choices[key]}
        disabled={disabled}
        onCheckedChange={(checked) =>
          onChange(changeCheckoutCardChoice(choices, key, checked === true))
        }
      />
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={`${id}-${key}`} className="leading-snug">
          {label}
        </Label>
        <p id={`${id}-${key}-terms`} className="text-xs text-muted-foreground">
          {terms}
        </p>
      </div>
    </div>
  );

  const last4 = offer.savedCard?.last4;
  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-4 rounded-2xl border border-border p-4 text-sm"
    >
      <div id={`${id}-title`} className="flex flex-col gap-1">
        {children ?? <p className="font-medium">{CHECKOUT_CARD_COPY.title}</p>}
        <p className="text-xs text-muted-foreground">{CHECKOUT_CARD_COPY.optOut}</p>
      </div>
      {offerSave
        ? row('saveCard', CHECKOUT_CARD_COPY.saveCard, CHECKOUT_CARD_COPY.saveCardNote)
        : null}
      {offer.autopay
        ? row('autopay', CHECKOUT_CARD_COPY.autopay, AUTOPAY_CONSENT_TEXT)
        : null}
      {offer.autoReload
        ? row(
            'autoReload',
            CHECKOUT_CARD_COPY.autoReload,
            <>
              {autoReloadConsentText({ currency, ...offer.autoReload })}{' '}
              {CHECKOUT_CARD_COPY.autoReloadWait}
            </>,
          )
        : null}
      {offer.savedCard ? (
        <p className="text-xs text-muted-foreground">
          {paying
            ? CHECKOUT_CARD_COPY.usesPaidCard
            : last4
              ? CHECKOUT_CARD_COPY.usesSavedCard(last4)
              : null}
        </p>
      ) : null}
    </div>
  );
}
