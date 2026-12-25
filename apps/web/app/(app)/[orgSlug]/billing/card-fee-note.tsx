import {
  cardFeeFor,
  describeCardFeePolicy,
  type CardFeePolicyVM,
} from '@iconicedu/shared-types';
import { formatMinor } from '@iconicedu/web/lib/billing/family-billing.api';

/**
 * ADR-035: the card processing fee a card payment adds, shown before the family
 * pays. With an amount it names the fee and the total charged; without one it
 * describes how the fee is worked out. Nothing shows when no fee applies.
 */
export function CardFeeNote({
  policy,
  amountMinor = null,
  what = 'Paying by card',
  className = 'text-sm text-muted-foreground',
}: {
  policy: CardFeePolicyVM | null | undefined;
  amountMinor?: number | null;
  /** How the sentence starts, e.g. "Each automatic charge". */
  what?: string;
  className?: string;
}) {
  if (!policy) return null;
  const money = (minor: number) => formatMinor(minor, policy.currency);
  const text = cardFeeSentence(policy, amountMinor, what, money);
  return text ? <p className={className}>{text}</p> : null;
}

export function cardFeeSentence(
  policy: CardFeePolicyVM,
  amountMinor: number | null,
  what: string,
  money: (minor: number) => string,
) {
  if (amountMinor === null || amountMinor <= 0)
    return `${what} adds a card processing fee: ${describeCardFeePolicy(policy, money)}.`;
  const fee = cardFeeFor(amountMinor, policy);
  if (fee.chargeMinor <= 0) return null;
  const tax = fee.taxMinor > 0 ? ' including tax' : '';
  return `${what} adds a ${money(fee.chargeMinor)} card processing fee${tax}, so the card is charged ${money(amountMinor + fee.chargeMinor)}.`;
}
