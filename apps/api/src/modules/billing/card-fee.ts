import type { Prisma } from '@prisma/client';
import {
  cardFeeFor,
  platformFeatureFlagKeys,
  type CardFeePolicyVM,
  type CardFeeVM,
} from '@iconicedu/shared-types';
import { evaluateApiBooleanFlag } from '@iconicedu/api/lib/flags/feature-flags';

/**
 * ADR-035 phase 2: the card processing fee an organization passes on to
 * families. Card payments (booking checkout, bill payments, top-ups, autopay
 * and auto-reload) add it, with tax at the organization's rate, on top of the
 * payment's amount; bank transfers, manual payments and credit never do.
 *
 * The fee is academy income kept on the payment it was charged with. It never
 * enters the credit ledger, so settlement, offers, margin and tutor pay are
 * unchanged.
 */

type Db = Pick<
  Prisma.TransactionClient,
  'familyCardFeeSetting' | 'tutoringPricingSetting'
>;

const NO_FEE: CardFeeVM = { feeMinor: 0, taxMinor: 0, chargeMinor: 0 };

/** Whether `enable-family-card-fee` is on for an organization (default off). */
export function cardFeeFlagOn(orgId: string) {
  return evaluateApiBooleanFlag({
    flagKey: platformFeatureFlagKeys.enableFamilyCardFee,
    distinctId: `org:${orgId}`,
    personProperties: { org_id: orgId },
  });
}

/**
 * The card fee in force for an organization's currency on `at`, with its tax
 * rate; null when the flag is off, no setting exists, or it is switched off.
 * Read it before a payment's transaction: it may ask PostHog.
 */
export async function readCardFeePolicy(
  db: Db,
  orgId: string,
  currency: string,
  at = new Date(),
): Promise<CardFeePolicyVM | null> {
  if (!(await cardFeeFlagOn(orgId))) return null;
  return readCardFeePolicyIgnoringFlag(db, orgId, currency, at);
}

/** The policy as stored, without asking PostHog. */
export async function readCardFeePolicyIgnoringFlag(
  db: Db,
  orgId: string,
  currency: string,
  at = new Date(),
): Promise<CardFeePolicyVM | null> {
  const code = currency.toUpperCase();
  const day = new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const setting = await db.familyCardFeeSetting.findFirst({
    where: { orgId, currency: code, effectiveFrom: { lte: day } },
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
  });
  if (!setting?.enabled) return null;
  const tax = await db.tutoringPricingSetting.findFirst({
    where: { orgId, kind: 'tax_rate', currency: code, effectiveFrom: { lte: day } },
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    select: { amount: true, taxInclusive: true, label: true },
  });
  return {
    currency: code,
    rateBasisPoints: setting.rateBasisPoints,
    fixedMinor: Number(setting.fixedMinor),
    taxBasisPoints: tax?.amount ?? 0,
    taxInclusive: tax?.taxInclusive ?? false,
    taxLabel: tax?.label ?? null,
  };
}

/** The fee on one card payment of `amountMinor`, or none without a policy. */
export function cardFeeOn(amountMinor: number, policy: CardFeePolicyVM | null) {
  return policy ? cardFeeFor(amountMinor, policy) : NO_FEE;
}

/** The columns a payment or checkout attempt stores for its fee. */
export function cardFeeColumns(fee: CardFeeVM) {
  return {
    cardFeeMinor: BigInt(fee.feeMinor),
    cardFeeTaxMinor: BigInt(fee.taxMinor),
  };
}

/** What the card is charged: the payment's amount plus its fee and tax. */
export function chargedMinor(payment: {
  amountMinor: bigint | number;
  cardFeeMinor?: bigint | number | null;
  cardFeeTaxMinor?: bigint | number | null;
}) {
  return (
    Number(payment.amountMinor) +
    Number(payment.cardFeeMinor ?? 0) +
    Number(payment.cardFeeTaxMinor ?? 0)
  );
}

/**
 * Stripe Checkout lines for the fee: one "Card processing fee" line, and its
 * tax on its own line, so the family sees both before paying.
 */
export function cardFeeLines(
  fee: {
    cardFeeMinor?: bigint | number | null;
    cardFeeTaxMinor?: bigint | number | null;
  },
  taxLabel: string | null = null,
) {
  const feeMinor = Number(fee.cardFeeMinor ?? 0);
  const taxMinor = Number(fee.cardFeeTaxMinor ?? 0);
  if (feeMinor <= 0) return [];
  return [
    { name: 'Card processing fee', amountMinor: feeMinor },
    ...(taxMinor > 0
      ? [
          {
            name: `${taxLabel?.trim() || 'Tax'} on card processing fee`,
            amountMinor: taxMinor,
          },
        ]
      : []),
  ];
}
