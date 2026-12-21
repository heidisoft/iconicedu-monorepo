import type { Metadata } from 'next';
import { PayPage } from './pay-page';

export const metadata: Metadata = {
  title: 'Pay',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * The payment form on a page of its own, for the mobile app's in-app browser
 * (ADR-030). It needs no sign-in: the session's client secret, in the URL
 * fragment, opens that one payment only. The app checks that it settled.
 */
export default function Page() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center p-4">
      <PayPage />
    </main>
  );
}
