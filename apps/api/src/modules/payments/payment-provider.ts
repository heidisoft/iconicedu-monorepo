import type {
  PaymentProviderCapabilitiesVM,
  PaymentProviderKind,
  PaymentProviderStatus,
  PaymentProviderVM,
} from '@iconicedu/shared-types';

/** The stored row for one organization and provider (`org_payment_providers`). */
export interface PaymentProviderRecord {
  id: string;
  provider: string;
  status: string;
  externalAccountId: string | null;
  connectionMethod: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: string[];
  disabledReason: string | null;
  paymentInstructions: string | null;
  statusSyncedAt: Date | null;
  applicationFeeBasisPoints?: number;
  apiKeyHint?: string | null;
  livemode?: boolean | null;
  webhookEndpointId?: string | null;
}

/**
 * One way an organization can accept money (ADR-008). Booking and billing ask
 * the provider what it can do instead of naming a provider, so adding one is a
 * new adapter, not a change to the ledger or bills.
 *
 * Adapters own connection and status today. Checkout, saved methods and
 * refunds join this contract with TASK-006 and TASK-013.
 */
export interface PaymentProviderAdapter {
  readonly kind: PaymentProviderKind;
  readonly capabilities: PaymentProviderCapabilitiesVM;
  /** Whether the server holds the credentials this provider needs. */
  isAvailable(): boolean;
  /** Whether an account the organization already has can be linked, instead of creating one. */
  canLinkExistingAccount(): boolean;
  /** Stripe: whether the platform can create or link a Connect account. */
  connectAvailable?(): boolean;
}

export function describePaymentProvider(
  adapter: PaymentProviderAdapter,
  record: PaymentProviderRecord | null,
): PaymentProviderVM {
  // A Stripe row with no account is only an unfinished OAuth attempt.
  const unlinked = adapter.kind === 'stripe' && !record?.externalAccountId;
  return {
    provider: adapter.kind,
    status:
      !record || (unlinked && record.status === 'pending')
        ? 'not_connected'
        : (record.status as PaymentProviderStatus),
    available: adapter.isAvailable(),
    capabilities: adapter.capabilities,
    canLinkExistingAccount: adapter.canLinkExistingAccount(),
    externalAccountId: record?.externalAccountId ?? null,
    connectAvailable: adapter.connectAvailable?.() ?? false,
    connectionMethod:
      (record?.connectionMethod as PaymentProviderVM['connectionMethod']) ?? null,
    apiKeyHint: record?.apiKeyHint ?? null,
    livemode: record?.livemode ?? null,
    webhookManaged: Boolean(record?.webhookEndpointId),
    chargesEnabled: record?.chargesEnabled ?? false,
    payoutsEnabled: record?.payoutsEnabled ?? false,
    requirementsDue: record?.requirementsDue ?? [],
    disabledReason: record?.disabledReason ?? null,
    paymentInstructions: record?.paymentInstructions ?? null,
    statusSyncedAt: record?.statusSyncedAt?.toISOString() ?? null,
    applicationFeeBasisPoints: record?.applicationFeeBasisPoints ?? 0,
  };
}

/**
 * The platform's application fee on one payment (CON-005), rounded down so
 * the organization is never charged more than its rate. Set per organization
 * by platform operations; 0 means no fee.
 */
export function applicationFeeFor(amountMinor: number, basisPoints: number) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)
    throw new RangeError('Invalid payment amount');
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 2000)
    throw new RangeError('Invalid application fee rate');
  return Number((BigInt(amountMinor) * BigInt(basisPoints)) / 10_000n);
}
