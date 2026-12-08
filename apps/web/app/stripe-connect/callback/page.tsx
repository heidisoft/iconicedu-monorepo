import { Suspense } from 'react';
import type { Metadata } from 'next';

import { StripeConnectCallback } from './stripe-connect-callback';

export const metadata: Metadata = {
  title: 'Linking Stripe',
  robots: { index: false, follow: false },
};

/**
 * Stripe Connect OAuth returns here for every organization (one registered
 * redirect URI). The client finishes the link for the organization that started it.
 */
export default function StripeConnectCallbackPage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Suspense>
        <StripeConnectCallback />
      </Suspense>
    </main>
  );
}
