import React from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { cardFeeSentence, type CardFeePolicyVM } from '@iconicedu/shared-types';
import { formatMinor } from '@/lib/billing/billing-format';

/**
 * ADR-035 phase 2b: the card processing fee a card payment adds, shown before
 * the family pays, in the same words as web. With an amount it names the fee
 * and the total charged; without one it describes how the fee is worked out.
 * Nothing shows when the academy passes no card fee on.
 */
export function CardFeeNote({
  policy,
  amountMinor = null,
  what = 'Paying by card',
  style,
}: {
  policy: CardFeePolicyVM | null | undefined;
  amountMinor?: number | null;
  /** How the sentence starts, e.g. "Each automatic charge". */
  what?: string;
  style?: StyleProp<TextStyle>;
}) {
  if (!policy) return null;
  const text = cardFeeSentence(policy, amountMinor, what, (minor) =>
    formatMinor(minor, policy.currency),
  );
  return text ? (
    <Text accessibilityLiveRegion="polite" style={style}>
      {text}
    </Text>
  ) : null;
}
