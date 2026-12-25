import type { PrismaService } from '@iconicedu/api/prisma/prisma.service';

type SettingsReader = Pick<PrismaService, 'orgBillingSetting'>;

/**
 * Whether the organization offers Stripe Checkout Adaptive Pricing today: the
 * latest billing settings already in effect decide. Amounts the API records stay
 * in the billing currency either way; Stripe reports the session in that
 * currency and puts the family's currency in `presentment_details`.
 *
 * A checkout in another currency (a family billed in its own currency,
 * ADR-035) never uses it: the family already sees its own currency.
 */
export async function adaptivePricingEnabled(
  prisma: SettingsReader,
  orgId: string,
  now = new Date(),
  currency?: string,
): Promise<boolean> {
  const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const setting = await prisma.orgBillingSetting.findFirst({
    where: { orgId, effectiveFrom: { lte: today } },
    orderBy: { effectiveFrom: 'desc' },
    select: { adaptivePricing: true, currency: true },
  });
  if (!setting?.adaptivePricing) return false;
  return !currency || currency.toUpperCase() === setting.currency.toUpperCase();
}
