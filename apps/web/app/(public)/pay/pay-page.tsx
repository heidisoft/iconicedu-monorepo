'use client';

import * as React from 'react';
import {
  isAppReturnUrl,
  readPayPageFragment,
  type PayPageFragment,
} from '@iconicedu/shared-types';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Loader2,
} from '@iconicedu/ui-web';
import {
  CheckoutPanel,
  type CheckoutDialogProps,
} from '@iconicedu/web/components/payments/checkout-dialog';

/**
 * Reads the session from the fragment, shows the form, and once Stripe has
 * taken the payment hands back to the app, which waits for it to settle.
 */
export function PayPage({
  loadStripe,
  openApp = (url) => {
    // Checked again where it's used: only the app's own link, never a web address.
    if (isAppReturnUrl(url)) window.location.assign(url);
  },
}: {
  loadStripe?: CheckoutDialogProps['loadStripe'];
  openApp?: (url: string) => void;
}) {
  // undefined until the fragment is read: it never reaches the server.
  const [page, setPage] = React.useState<PayPageFragment | null | undefined>(undefined);
  const [done, setDone] = React.useState(false);

  React.useEffect(() => setPage(readPayPageFragment(window.location.hash)), []);

  if (page === undefined)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Loading…
      </p>
    );

  if (page === null)
    return (
      <Card>
        <CardContent className="py-6 text-sm">
          This payment link isn&apos;t complete. Go back to the app and try again.
        </CardContent>
      </Card>
    );

  const card = page.purpose === 'card';
  const backToApp = () => {
    if (page.returnUrl) openApp(page.returnUrl);
  };

  if (done)
    return (
      <Card>
        <CardHeader>
          <CardTitle>{card ? 'Card sent to Stripe' : 'Payment sent'}</CardTitle>
          <CardDescription>
            {page.returnUrl
              ? 'Go back to the app. It will show once it is confirmed.'
              : 'Close this page and go back to the app. It will show once it is confirmed.'}
          </CardDescription>
        </CardHeader>
        {page.returnUrl ? (
          <CardContent>
            <Button onClick={backToApp}>Back to the app</Button>
          </CardContent>
        ) : null}
      </Card>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{card ? 'Save a card' : 'Pay'}</CardTitle>
        <CardDescription>
          {card
            ? "You won't be charged today. This only saves your card."
            : 'Pay securely. Your card details go straight to Stripe.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CheckoutPanel
          checkout={page.checkout}
          submitLabel={card ? 'Save card' : 'Pay now'}
          loadStripe={loadStripe}
          onConfirmed={() => {
            setDone(true);
            backToApp();
          }}
        />
      </CardContent>
    </Card>
  );
}
