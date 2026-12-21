import {
  stripeAccountWebhookPath,
  type ConnectStripeApiKeyPayload,
  type PaymentProviderStatus,
  type PaymentProvidersVM,
  type CheckoutStartVM,
  type SetStripePublishableKeyPayload,
  type StripeConnectRedirectVM,
} from '@iconicedu/shared-types';

type ApiClient = {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
};

const base = (orgId: string) => `/billing/${encodeURIComponent(orgId)}/payment-providers`;

/** Typed calls for the organization's payment providers (apps/api `billing/:orgId/payment-providers`). */
export function paymentProvidersApi(api: ApiClient, orgId: string) {
  return {
    list: () => api.get<PaymentProvidersVM>(base(orgId)),
    startStripeOnboarding: (input: { returnPath: string; refreshPath: string }) =>
      api.post<StripeConnectRedirectVM>(`${base(orgId)}/stripe/onboarding`, input),
    startStripeOAuth: () =>
      api.post<StripeConnectRedirectVM>(`${base(orgId)}/stripe/oauth`, {}),
    completeStripeOAuth: (input: { code: string; state: string }) =>
      api.post<{ status: PaymentProviderStatus }>(
        `${base(orgId)}/stripe/oauth/complete`,
        input,
      ),
    refreshStripe: () =>
      api.post<{ status: PaymentProviderStatus }>(`${base(orgId)}/stripe/refresh`, {}),
    setStripeEnabled: (input: { enabled: boolean; reason: string }) =>
      api.put<{ status: PaymentProviderStatus }>(`${base(orgId)}/stripe/enabled`, input),
    /** Self-serve Stripe with the organization's own key (ADR-011). */
    connectStripeApiKey: (input: ConnectStripeApiKeyPayload) =>
      api.put<{ status: PaymentProviderStatus }>(`${base(orgId)}/stripe/api-key`, input),
    /** Own key: the publishable key families' payment form loads with (ADR-030). */
    setStripePublishableKey: (input: SetStripePublishableKeyPayload) =>
      api.put<{ publishableKeySet: boolean }>(
        `${base(orgId)}/stripe/publishable-key`,
        input,
      ),
    /** A session staff mount to check the payment form loads (ADR-030 TASK-020). */
    testPaymentForm: () =>
      api.post<CheckoutStartVM>(`${base(orgId)}/stripe/test-form`, {}),
    removeStripeApiKey: (input: { reason: string }) =>
      api.post<{ status: PaymentProviderStatus }>(
        `${base(orgId)}/stripe/api-key/remove`,
        input,
      ),
    configureManual: (input: {
      enabled: boolean;
      paymentInstructions?: string;
      reason: string;
    }) => api.put<{ status: PaymentProviderStatus }>(`${base(orgId)}/manual`, input),
  };
}

/**
 * Where the organization's own Stripe account sends webhooks: the API's public
 * address plus the organization's slug, like its app URLs. Null when the API
 * address is unknown.
 */
export function stripeAccountWebhookUrl(
  orgSlug: string,
  apiBase = process.env.NEXT_PUBLIC_API_URL,
) {
  const trimmed = apiBase?.trim().replace(/\/+$/, '');
  return trimmed ? `${trimmed}${stripeAccountWebhookPath(orgSlug)}` : null;
}

/** The API can register the webhook itself only on a public https address. */
export function canRegisterWebhook(url: string | null) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Stripe returns to one fixed callback page for every organization, so the
 * settings page remembers which organization started the link. The API still
 * checks the single-use state against that organization.
 */
export const STRIPE_LINK_STORAGE_KEY = 'iconicedu.stripe-connect.pending';

export interface PendingStripeLink {
  orgId: string;
  orgSlug: string;
  startedAt: number;
}

const PENDING_LINK_TTL_MS = 15 * 60_000;

export function readPendingStripeLink(
  storage: Pick<Storage, 'getItem'>,
  now = Date.now(),
): PendingStripeLink | null {
  try {
    const value = JSON.parse(
      storage.getItem(STRIPE_LINK_STORAGE_KEY) ?? 'null',
    ) as Partial<PendingStripeLink> | null;
    if (
      !value ||
      typeof value.orgId !== 'string' ||
      typeof value.orgSlug !== 'string' ||
      !/^[a-z0-9-]+$/i.test(value.orgSlug) ||
      typeof value.startedAt !== 'number' ||
      now - value.startedAt > PENDING_LINK_TTL_MS
    )
      return null;
    return { orgId: value.orgId, orgSlug: value.orgSlug, startedAt: value.startedAt };
  } catch {
    return null;
  }
}

export const PAYMENT_STATUS_LABELS: Record<PaymentProviderStatus, string> = {
  not_connected: 'Not connected',
  pending: 'Setup unfinished',
  active: 'Taking payments',
  restricted: 'Paused by Stripe',
  disconnected: 'Access revoked',
  disabled: 'Turned off',
};
