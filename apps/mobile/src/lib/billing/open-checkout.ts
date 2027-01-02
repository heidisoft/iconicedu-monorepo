import * as WebBrowser from 'expo-web-browser';
import {
  payPagePath,
  type CheckoutStartVM,
  type CheckoutStateVM,
} from '@iconicedu/shared-types';
import { fetchCheckoutState } from '@/lib/api/billing';
import { webAppUrl } from './billing-format';

type Options = {
  /** Saving a card charges nothing, and the pay page says so. */
  purpose?: 'payment' | 'card';
  open?: (url: string) => Promise<unknown>;
  readState?: (orgId: string, sessionId: string) => Promise<CheckoutStateVM>;
  /** How long to wait for the API to settle a payment after the page closes. */
  waitMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * Opens what the API returned (ADR-030): IconicEdu's own pay page in the
 * in-app browser, or Stripe's page when the API answered `redirect`. Once the
 * family closes the browser, waits briefly for the API to settle an in-page
 * payment, so the screen refreshes with it. Returns that state, or null for
 * Stripe's page or when it is still being confirmed.
 */
export async function openCheckout(
  orgId: string,
  start: CheckoutStartVM,
  {
    purpose = 'payment',
    open = (url) => WebBrowser.openBrowserAsync(url),
    readState = fetchCheckoutState,
    waitMs = 6_000,
    pollMs = 1_500,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: Options = {},
): Promise<CheckoutStateVM | null> {
  if (start.kind === 'redirect') {
    await open(start.url);
    return null;
  }
  await open(webAppUrl(payPagePath(start, { purpose })));
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const state = await readState(orgId, start.sessionId);
      // Never paid (closed without paying) reads pending; that is fine too.
      if (state.state !== 'pending') return state;
    } catch {
      // The webhook settles it either way; the screen refreshes regardless.
    }
    if (Date.now() >= deadline) return null;
    await sleep(pollMs);
  }
}
