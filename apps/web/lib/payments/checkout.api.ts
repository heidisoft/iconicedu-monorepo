import type { CheckoutStartVM } from '@iconicedu/shared-types';

/** A session the payment form on our own page opens (ADR-030). */
export type InPageCheckout = Extract<CheckoutStartVM, { kind: 'in_page' }>;

/**
 * Where a payment or card setup started on our own page stands. The page waits
 * for `settled` from the API, never the form's word alone. Only the family that
 * started it may read it.
 */
export const checkoutStatePath = (orgId: string, sessionId: string) =>
  `/billing/${encodeURIComponent(orgId)}/checkouts/${encodeURIComponent(sessionId)}`;
