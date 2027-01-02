import type { Prisma } from '@prisma/client';
import { getLocalDate } from '@iconicedu/utils';
import { postLedgerOperation } from './credit-ledger.repository';

type Tx = Prisma.TransactionClient;

/** The academy-wide top-up bonus rule in effect on a date, if it is on (ADR-024). */
export function topUpBonusRuleOn<
  R extends {
    offerType: string;
    scope: string;
    enabled: boolean;
    basisPoints: number;
    minAmountMinor: number | null;
    effectiveFrom: string;
    label: string;
    id: string;
  },
>(rows: readonly R[], date: string): R | null {
  const latest = rows
    .filter(
      (row) =>
        row.offerType === 'topup_bonus' &&
        row.scope === 'organization' &&
        row.effectiveFrom <= date,
    )
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return latest?.enabled && latest.minAmountMinor ? latest : null;
}

/** The bonus a manual top-up earns, rounded half up to a minor unit; 0 below the minimum. */
export function topUpBonusMinor(
  creditMinor: number,
  rule: { basisPoints: number; minAmountMinor: number | null },
) {
  if (!rule.minAmountMinor || creditMinor < rule.minAmountMinor) return 0;
  return Math.floor((creditMinor * rule.basisPoints * 2 + 10_000) / 20_000);
}

/**
 * Grants the top-up bonus as promotional credit, inside the payment's
 * settlement. Only the credit the family chose to add counts (not bills or
 * scheduled top-ups), and an account gets at most one bonus a month, in the
 * organization's billing timezone. Returns the bonus granted, or 0.
 */
export async function grantTopUpBonus(
  tx: Tx,
  input: {
    orgId: string;
    billingAccountId: string;
    paymentId: string;
    creditMinor: number;
    now: Date;
  },
) {
  if (input.creditMinor <= 0) return 0;
  const settings = await tx.orgBillingSetting.findFirst({
    where: { orgId: input.orgId, effectiveFrom: { lte: input.now } },
    orderBy: { effectiveFrom: 'desc' },
    select: { billingTimezone: true },
  });
  const today =
    getLocalDate(input.now.toISOString(), settings?.billingTimezone ?? 'UTC') ??
    input.now.toISOString().slice(0, 10);
  const offers = await tx.tutoringAutomaticOffer.findMany({
    where: {
      orgId: input.orgId,
      offerType: 'topup_bonus',
      createdAt: { lte: input.now },
    },
  });
  const rule = topUpBonusRuleOn(
    offers.map((row) => ({
      ...row,
      minAmountMinor: row.minAmountMinor === null ? null : Number(row.minAmountMinor),
      effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10),
    })),
    today,
  );
  if (!rule) return 0;
  const bonus = topUpBonusMinor(input.creditMinor, rule);
  if (!bonus) return 0;
  const month = new Date(`${today.slice(0, 7)}-01T00:00:00.000Z`);
  const used = await tx.tutoringTopupBonus.findUnique({
    where: {
      orgId_billingAccountId_month: {
        orgId: input.orgId,
        billingAccountId: input.billingAccountId,
        month,
      },
    },
    select: { id: true },
  });
  if (used) return 0;
  const posting = await postLedgerOperation(tx, {
    orgId: input.orgId,
    billingAccountId: input.billingAccountId,
    operationKey: `topup-bonus:${input.paymentId}`,
    operation: { type: 'promotional_grant', amountMinor: bonus },
    actor: { kind: 'system', id: null },
    reason: rule.label,
    requestSource: 'topup-bonus',
  });
  await tx.tutoringTopupBonus.create({
    data: {
      orgId: input.orgId,
      offerId: rule.id,
      billingAccountId: input.billingAccountId,
      month,
      paymentId: input.paymentId,
      bonusMinor: BigInt(bonus),
      postingId: posting.postingId,
    },
  });
  return bonus;
}
