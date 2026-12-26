import type { EffectiveRowVM } from './billing-settings';

/**
 * ADR-035 phase 2: the card processing fee an organization passes on to
 * families, as it applies now in one currency. Tax is always applied to the
 * fee at the organization's rate.
 */
export interface CardFeePolicyVM {
  currency: string;
  /** The processor's rate, in basis points of the payment total. */
  rateBasisPoints: number;
  /** A fixed amount per payment, in minor units. */
  fixedMinor: number;
  /** The organization's tax rate on the fee; 0 when no tax applies. */
  taxBasisPoints: number;
  /** When true the fee includes its tax; otherwise tax is added to it. */
  taxInclusive: boolean;
  taxLabel: string | null;
}

/** The fee on one card payment. `chargeMinor` is what is added to the payment. */
export interface CardFeeVM {
  /** The fee before tax. */
  feeMinor: number;
  taxMinor: number;
  /** Fee plus tax: what the card is charged on top of the payment. */
  chargeMinor: number;
}

/** A card fee setting, as staff see it under Payments. */
export interface CardFeeSettingRowVM extends EffectiveRowVM {
  currency: string;
  enabled: boolean;
  rateBasisPoints: number;
  fixedMinor: number;
}

/** Staff publish a card fee setting from a date; `enabled: false` switches it off. */
export interface PublishCardFeeSettingPayload {
  currency: string;
  enabled: boolean;
  rateBasisPoints: number;
  fixedMinor: number;
  effectiveFrom: string;
  reason: string;
}

/** The most a rate may be: 10%, above any card processor's own charge. */
export const MAX_CARD_FEE_RATE_BASIS_POINTS = 1000;

const roundHalfUp = (numerator: number, denominator: number) =>
  Math.floor((numerator * 2 + denominator) / (denominator * 2));

/**
 * The fee on a card payment of `totalMinor` (tax included):
 * `round(total x rate) + fixed`, then the organization's tax. With inclusive
 * tax the fee already holds its tax, split out here; otherwise tax is added.
 */
export function cardFeeFor(
  totalMinor: number,
  policy: Pick<
    CardFeePolicyVM,
    'rateBasisPoints' | 'fixedMinor' | 'taxBasisPoints' | 'taxInclusive'
  > | null,
): CardFeeVM {
  if (!policy || !Number.isSafeInteger(totalMinor) || totalMinor <= 0)
    return { feeMinor: 0, taxMinor: 0, chargeMinor: 0 };
  const gross =
    roundHalfUp(totalMinor * policy.rateBasisPoints, 10_000) + policy.fixedMinor;
  if (gross <= 0) return { feeMinor: 0, taxMinor: 0, chargeMinor: 0 };
  const rate = policy.taxBasisPoints;
  if (rate <= 0) return { feeMinor: gross, taxMinor: 0, chargeMinor: gross };
  if (policy.taxInclusive) {
    const net = roundHalfUp(gross * 10_000, 10_000 + rate);
    return { feeMinor: net, taxMinor: gross - net, chargeMinor: gross };
  }
  const tax = roundHalfUp(gross * rate, 10_000);
  return { feeMinor: gross, taxMinor: tax, chargeMinor: gross + tax };
}

const percent = (basisPoints: number) => `${Number((basisPoints / 100).toFixed(2))}%`;

/**
 * "2.9% + USD 0.30 per card payment, plus tax". Pass the app's money formatter
 * for the currency's style.
 */
export function describeCardFeePolicy(
  policy: Pick<
    CardFeePolicyVM,
    'currency' | 'rateBasisPoints' | 'fixedMinor' | 'taxBasisPoints' | 'taxInclusive'
  >,
  money: (minor: number) => string = (minor) =>
    `${policy.currency} ${(minor / 100).toFixed(2)}`,
) {
  const parts = [
    policy.rateBasisPoints > 0 ? percent(policy.rateBasisPoints) : null,
    policy.fixedMinor > 0 ? money(policy.fixedMinor) : null,
  ].filter(Boolean);
  const tax =
    policy.taxBasisPoints > 0
      ? policy.taxInclusive
        ? ', tax included'
        : ', plus tax'
      : '';
  return `${parts.join(' + ')} per card payment${tax}`;
}

/**
 * ADR-035: the sentence shown before a card payment, the same on web and
 * mobile. With an amount it names the fee and the total charged; without one
 * it describes how the fee is worked out. Null when no fee applies.
 */
export function cardFeeSentence(
  policy: CardFeePolicyVM,
  amountMinor: number | null,
  what: string,
  money: (minor: number) => string,
): string | null {
  if (amountMinor === null || amountMinor <= 0)
    return `${what} adds a card processing fee: ${describeCardFeePolicy(policy, money)}.`;
  const fee = cardFeeFor(amountMinor, policy);
  if (fee.chargeMinor <= 0) return null;
  const tax = fee.taxMinor > 0 ? ' including tax' : '';
  return `${what} adds a ${money(fee.chargeMinor)} card processing fee${tax}, so the card is charged ${money(amountMinor + fee.chargeMinor)}.`;
}

/**
 * ADR-035: what a booking charges the card today, with the card processing fee
 * named, so the total matches the payment page.
 */
export function cardFeeChargedTodayLabel(
  amountMinor: number,
  policy: CardFeePolicyVM | null | undefined,
  money: (minor: number) => string,
): string {
  const fee = policy ? cardFeeFor(amountMinor, policy) : null;
  if (!fee?.chargeMinor) return `Charged today: ${money(amountMinor)}`;
  const tax = fee.taxMinor > 0 ? ' and its tax' : '';
  return `Charged today: ${money(amountMinor + fee.chargeMinor)}, including a ${money(fee.chargeMinor)} card processing fee${tax}. ${money(amountMinor)} becomes credit.`;
}
