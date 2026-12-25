import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  AUTOPAY_CONSENT_TEXT,
  nextAutopayCharge,
  type CardFeePolicyVM,
  type FamilyBillingAccountVM,
} from '@iconicedu/shared-types';
import { CardFeeNote } from '@/components/billing/card-fee-note';
import { formatMinor } from '@/lib/billing/billing-format';
import type { makeBillingStyles } from '@/lib/billing/billing-screen-styles';

/** Today where the family is; only for wording, the API decides when to charge. */
function localToday() {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * Autopay for bills: whether it is on, what it charges next, and turning it on or
 * off with the saved card. Saving a card stays on the web.
 */
export function AutopayCard({
  account,
  busy,
  onSetAutopay,
  onSaveCardOnWeb,
  cardFee = null,
  s,
}: {
  account: FamilyBillingAccountVM;
  /** ADR-035: the card fee each automatic charge adds. */
  cardFee?: CardFeePolicyVM | null;
  busy: boolean;
  onSetAutopay: (enabled: boolean) => void;
  onSaveCardOnWeb: () => void;
  s: ReturnType<typeof makeBillingStyles>;
}) {
  const [consent, setConsent] = useState(false);
  const card = account.savedCard;
  const isOn = Boolean(card?.autopay);
  const paused = isOn && Boolean(card?.autopayPaused);
  const next = nextAutopayCharge(account.openItems, localToday());
  const amount = next ? formatMinor(next.amountMinor, account.currency) : '';
  const turnOff = (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Turn off autopay"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={() => onSetAutopay(false)}
      style={[s.secondaryButton, busy && s.disabled]}
    >
      <Text style={s.secondaryButtonText}>Turn off</Text>
    </TouchableOpacity>
  );

  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={s.title}>Autopay for bills</Text>
        <Text style={paused ? s.error : s.muted}>
          {paused ? 'Paused' : isOn ? 'On' : 'Off'}
        </Text>
      </View>
      {isOn && !paused && (
        <Text style={s.body}>
          {!next
            ? 'Nothing to charge right now.'
            : next.dueNow
              ? `Charges ${amount} within a day.`
              : `Charges ${amount} on ${next.dueDate}.`}
        </Text>
      )}
      {paused && (
        <Text style={s.error}>
          Your card was declined several times. Accept again to retry.
        </Text>
      )}
      <Text style={s.muted}>
        Pays monthly bills and top-ups from your saved card
        {card?.last4 ? ` ending ${card.last4}` : ''} on their due date.
      </Text>
      <CardFeeNote policy={cardFee} what="Each automatic charge" style={s.muted} />
      {!card ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={onSaveCardOnWeb}
          style={s.secondaryButton}
        >
          <Text style={s.secondaryButtonText}>Save a card on the web for autopay</Text>
        </TouchableOpacity>
      ) : (
        (!isOn || paused) && (
          <>
            <TouchableOpacity
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consent }}
              accessibilityLabel={AUTOPAY_CONSENT_TEXT}
              onPress={() => setConsent((value) => !value)}
              style={[s.chip, consent && s.chipSelected, { borderRadius: 12 }]}
            >
              <Text style={s.chipText}>
                {consent ? '☑ ' : '☐ '}
                {AUTOPAY_CONSENT_TEXT}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || !consent }}
              disabled={busy || !consent}
              onPress={() => {
                onSetAutopay(true);
                setConsent(false);
              }}
              style={[s.button, (busy || !consent) && s.disabled]}
            >
              <Text style={s.buttonText}>
                {paused ? 'Turn autopay back on' : 'Turn on autopay'}
              </Text>
            </TouchableOpacity>
          </>
        )
      )}
      {isOn && turnOff}
    </View>
  );
}
