import type { CheckoutStartVM, CheckoutUi } from '@iconicedu/shared-types';
import type { CheckoutSessionHandle } from './stripe/stripe-connect.gateway';

/** What the payment form on our own page loads with (ADR-030). */
export interface CheckoutClient {
  publishableKey: string;
  /** The Connect account; null with the academy's own key. */
  stripeAccount: string | null;
}

/** The page to make: the form when the client asked for it and it can load, else Stripe's. */
export function checkoutUiFor(
  requested: CheckoutUi | undefined,
  client: CheckoutClient | null,
): CheckoutUi {
  return requested === 'in_page' && client ? 'in_page' : 'hosted';
}

/** Which page an existing session was made for. */
export function sessionUi(handle: CheckoutSessionHandle): CheckoutUi {
  return handle.clientSecret ? 'in_page' : 'hosted';
}

/** What the client needs to open a session. */
export function toCheckoutStart(
  handle: CheckoutSessionHandle,
  client: CheckoutClient | null,
): CheckoutStartVM {
  if (handle.clientSecret && client)
    return {
      kind: 'in_page',
      sessionId: handle.id,
      clientSecret: handle.clientSecret,
      publishableKey: client.publishableKey,
      stripeAccount: client.stripeAccount,
    };
  if (handle.url) return { kind: 'redirect', url: handle.url };
  throw new Error('This checkout session cannot be opened here');
}
