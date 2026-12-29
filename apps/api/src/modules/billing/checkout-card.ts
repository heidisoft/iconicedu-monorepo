import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  autoReloadConsentText,
  type AutoReloadAmounts,
  type CheckoutCardPayload,
} from '@iconicedu/shared-types';
import { acceptedAutopayConsent } from './autopay-consent';
import { autoReloadSettingsError } from './family-credit-plan';
import { readCreditBounds } from './family-credit.repository';

type Db = Prisma.TransactionClient;

/** What a guardian accepted for the card they are paying with, checked. */
export interface AcceptedCardChoices {
  autopayConsentText: string | null;
  autoReload: (AutoReloadAmounts & { consentText: string }) | null;
}

/** Auto-reload consent kept on a pending card (`pending_auto_reload`). */
export interface PendingAutoReload extends AutoReloadAmounts {
  consentText: string;
  consentedByAccountId: string;
  consentedAt: string;
}

/**
 * Checks what came with a payment or a new card. Null when the card is not to be
 * kept. Both consents must be the exact words shown for the amounts sent, and the
 * amounts must fit the organization's bounds.
 */
export async function acceptedCardChoices(
  db: Db,
  input: CheckoutCardPayload & { orgId: string; currency: string },
): Promise<AcceptedCardChoices | null> {
  const autopayConsentText = acceptedAutopayConsent(input.autopayConsentText);
  let autoReload: AcceptedCardChoices['autoReload'] = null;
  if (input.autoReload) {
    const { thresholdMinor, reloadMinor, weeklyCapMinor } = input.autoReload;
    const amounts = { thresholdMinor, reloadMinor, weeklyCapMinor };
    const consentText = input.autoReload.consentText.trim();
    if (
      autoReloadSettingsError(amounts, await readCreditBounds(db, input.orgId)) ||
      consentText !==
        autoReloadConsentText({ currency: input.currency.toUpperCase(), ...amounts })
    )
      throw new BadRequestException({
        code: 'auto_reload_consent_changed',
        message: 'The auto-reload terms have changed. Refresh and accept them again.',
      });
    autoReload = { ...amounts, consentText };
  }
  if (!input.saveCard && !autopayConsentText && !autoReload) return null;
  return { autopayConsentText, autoReload };
}

/** The card a payment page would save, if it saves one. */
export async function readPendingCard(db: Db, orgId: string, sessionId: string) {
  return db.familyPaymentMethod.findFirst({
    where: { orgId, stripeSetupSessionId: sessionId, status: 'pending' },
    select: { id: true, autopayConsentText: true, pendingAutoReload: true },
  });
}

/** Whether an open payment page still does what the family chooses now. */
export function samePendingChoices(
  pending: Awaited<ReturnType<typeof readPendingCard>>,
  choices: AcceptedCardChoices | null,
) {
  if (!pending || !choices) return !pending && !choices;
  const reload = pending.pendingAutoReload as unknown as PendingAutoReload | null;
  return (
    (pending.autopayConsentText ?? null) === choices.autopayConsentText &&
    // The words name every amount, so equal words are equal terms.
    (reload?.consentText ?? null) === (choices.autoReload?.consentText ?? null)
  );
}

/** A card waiting for Stripe, with what its guardian accepted; nothing charges it yet. */
export async function createPendingCard(
  db: Db,
  input: {
    orgId: string;
    account: { id: string; currency: string };
    stripeAccountId: string;
    customerId: string;
    guardianId: string;
    choices: AcceptedCardChoices | null;
  },
) {
  const now = new Date();
  const { choices } = input;
  const pendingAutoReload: PendingAutoReload | null = choices?.autoReload
    ? {
        ...choices.autoReload,
        consentedByAccountId: input.guardianId,
        consentedAt: now.toISOString(),
      }
    : null;
  return db.familyPaymentMethod.create({
    data: {
      orgId: input.orgId,
      billingAccountId: input.account.id,
      currency: input.account.currency,
      provider: 'stripe',
      stripeAccountId: input.stripeAccountId,
      stripeCustomerId: input.customerId,
      ...(choices?.autopayConsentText
        ? {
            autopayConsentedByAccountId: input.guardianId,
            autopayConsentedAt: now,
            autopayConsentText: choices.autopayConsentText,
          }
        : {}),
      ...(pendingAutoReload
        ? { pendingAutoReload: { ...pendingAutoReload } as Prisma.InputJsonObject }
        : {}),
    },
    select: { id: true },
  });
}

/** What removing a card clears, in any state: no consent outlives it. */
export const REMOVED_CARD = {
  status: 'removed',
  autopayConsentedByAccountId: null,
  autopayConsentedAt: null,
  autopayConsentText: null,
  pendingAutoReload: Prisma.DbNull,
};

export async function dropPendingCard(db: Db, methodId: string) {
  await db.familyPaymentMethod.update({ where: { id: methodId }, data: REMOVED_CARD });
}
