'use client';

import * as React from 'react';
import { loadStripe as loadStripeJs } from '@stripe/stripe-js';
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements,
} from '@stripe/react-stripe-js/checkout';
import { Button, Loader2 } from '@iconicedu/ui-web';
import type { InPageCheckout } from '@iconicedu/web/lib/payments/checkout.api';
import { themeAppearance, type CheckoutDialogProps } from './checkout-dialog';

/**
 * Mounts a test session the way families' forms are mounted (ADR-030
 * TASK-020). Stripe loads the session only when the publishable key belongs
 * to the account the session was made on, so the form showing proves the keys
 * match. There is no submit button: nothing is saved.
 */
export function PaymentFormCheck({
  checkout,
  onClose,
  loadStripe = loadStripeJs,
}: {
  checkout: InPageCheckout;
  onClose: () => void;
  loadStripe?: CheckoutDialogProps['loadStripe'];
}) {
  const [unavailable, setUnavailable] = React.useState(false);
  const stripe = React.useMemo(
    () =>
      loadStripe(
        checkout.publishableKey,
        checkout.stripeAccount ? { stripeAccount: checkout.stripeAccount } : undefined,
      ).then(
        (loaded) => {
          if (!loaded) setUnavailable(true);
          return loaded;
        },
        () => {
          setUnavailable(true);
          return null;
        },
      ),
    [checkout.publishableKey, checkout.stripeAccount, loadStripe],
  );
  const options = React.useMemo(
    () => ({
      clientSecret: checkout.clientSecret,
      elementsOptions: { appearance: themeAppearance() },
    }),
    [checkout.clientSecret],
  );

  return (
    <section
      aria-label="Payment form test"
      className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card/70 p-4 text-sm sm:p-5"
    >
      {unavailable ? (
        <p role="alert">
          Stripe couldn&apos;t load in this browser, so the form couldn&apos;t be tested.
          Check for a content blocker and try again.
        </p>
      ) : (
        <CheckoutElementsProvider stripe={stripe} options={options}>
          <CheckResult />
        </CheckoutElementsProvider>
      )}
      <Button type="button" variant="outline" className="self-end" onClick={onClose}>
        Close test
      </Button>
    </section>
  );
}

function CheckResult() {
  const result = useCheckoutElements();
  if (result.type === 'loading')
    return (
      <p className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Testing the payment form…
      </p>
    );
  if (result.type === 'error')
    return (
      <div role="alert" className="flex flex-col gap-1">
        <p className="font-medium">The payment form didn&apos;t load.</p>
        <p className="text-muted-foreground">{result.error.message}</p>
        <p className="text-muted-foreground">
          Check that the publishable key comes from the same Stripe account as the secret
          key. Until it loads, families pay on Stripe&apos;s page.
        </p>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="font-medium">
        The payment form works. Families will pay on your page.
      </p>
      <p className="text-muted-foreground">
        This is the form families see. It&apos;s only a test: nothing entered here is
        saved.
      </p>
      <PaymentElement />
    </div>
  );
}
