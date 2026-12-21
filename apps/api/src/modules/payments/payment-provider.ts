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
  stripePublishableKey?: string | null;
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
}

export function describePaymentProvider(
  adapter: PaymentProviderAdapter,
  record: PaymentProviderRecord | null,
): PaymentProviderVM {
  // A Stripe row with no account was created by a setting saved before connecting.
  const unlinked = adapter.kind === 'stripe' && !record?.externalAccountId;
  return {
    provider: adapter.kind,
    status:
      !record || (unlinked && record.status === 'pending')
        ? 'not_connected'
        : (record.status as PaymentProviderStatus),
    available: adapter.isAvailable(),
    capabilities: adapter.capabilities,
    externalAccountId: record?.externalAccountId ?? null,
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
    publishableKeySet: Boolean(record?.stripePublishableKey),
  };
}
