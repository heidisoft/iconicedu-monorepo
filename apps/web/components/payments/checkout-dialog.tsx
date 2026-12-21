'use client';

import * as React from 'react';
import {
  loadStripe as loadStripeJs,
  type Appearance,
  type Stripe,
} from '@stripe/stripe-js';
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements,
} from '@stripe/react-stripe-js/checkout';
import type { CheckoutStateVM } from '@iconicedu/shared-types';
import { Button, Input, Label, Loader2 } from '@iconicedu/ui-web';
import { ResponsiveDialog } from '@iconicedu/ui-web/components/shared/responsive-dialog';
import type { InPageCheckout } from '@iconicedu/web/lib/payments/checkout.api';

type Phase =
  | { kind: 'form' }
  | { kind: 'confirming' }
  | { kind: 'slow' }
  | { kind: 'ended'; state: CheckoutStateVM['state'] };

export type CheckoutDialogProps = {
  /** The session to open; null keeps the dialog closed. */
  checkout: InPageCheckout | null;
  /** Saving a card charges nothing, and the form says so. */
  purpose: 'payment' | 'card';
  title: string;
  submitLabel: string;
  readState: (sessionId: string) => Promise<CheckoutStateVM>;
  /** The API settled it: refresh what the payment changed. */
  onSettled: (state: CheckoutStateVM) => void;
  /** Closed before it settled; whatever was paid still settles by webhook. */
  onClose: () => void;
  /** Stripe.js couldn't load or the form failed: open Stripe's own page instead. */
  onUseHostedPage: () => void;
  pollMs?: number;
  settleTimeoutMs?: number;
  loadStripe?: (
    key: string,
    options?: { stripeAccount: string },
  ) => Promise<Stripe | null>;
};

/**
 * The payment form on IconicEdu's own page (ADR-030): a Checkout Session in
 * `elements` mode on the academy's account. After the form confirms, the
 * dialog waits for the API to settle the payment from Stripe's webhook, as
 * the hosted page's return does, and only then reports success.
 */
export function CheckoutDialog({
  checkout,
  purpose,
  title,
  submitLabel,
  readState,
  onSettled,
  onClose,
  onUseHostedPage,
  pollMs = 2000,
  settleTimeoutMs = 60_000,
  loadStripe = loadStripeJs,
}: CheckoutDialogProps) {
  const [phase, setPhase] = React.useState<Phase>({ kind: 'form' });
  const sessionId = checkout?.sessionId ?? null;

  React.useEffect(() => setPhase({ kind: 'form' }), [sessionId]);

  // Waits for the API, never the form's word alone.
  React.useEffect(() => {
    if (!sessionId || (phase.kind !== 'confirming' && phase.kind !== 'slow')) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    const poll = async () => {
      try {
        const next = await readState(sessionId);
        if (cancelled) return;
        if (next.state === 'settled') return onSettled(next);
        if (next.state !== 'pending')
          return setPhase({ kind: 'ended', state: next.state });
      } catch {
        // A failed read is retried; the webhook settles the payment either way.
      }
      if (cancelled) return;
      if (Date.now() - startedAt >= settleTimeoutMs) setPhase({ kind: 'slow' });
      timer = setTimeout(() => void poll(), pollMs);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // Restarting on `slow` would reset the clock; keep polling quietly instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, phase.kind === 'confirming' || phase.kind === 'slow']);

  return (
    <ResponsiveDialog
      open={Boolean(checkout)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={
        purpose === 'card'
          ? "You won't be charged today. This only saves your card."
          : 'Pay securely. Your card details go straight to Stripe.'
      }
    >
      {phase.kind === 'form' && checkout ? (
        <CheckoutPanel
          checkout={checkout}
          submitLabel={submitLabel}
          onConfirmed={() => setPhase({ kind: 'confirming' })}
          onUseHostedPage={onUseHostedPage}
          loadStripe={loadStripe}
        />
      ) : null}
      {phase.kind === 'confirming' ? (
        <p className="flex items-center gap-2 py-6 text-sm" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Confirming…
        </p>
      ) : null}
      {phase.kind === 'slow' ? (
        <div className="flex flex-col gap-3 py-4 text-sm" role="status">
          <p>
            {purpose === 'card'
              ? 'Your card is being confirmed. It will show here once it is.'
              : 'Your payment is being confirmed. It will show here once it is.'}{' '}
            You can close this.
          </p>
          <Button variant="outline" className="self-end" onClick={onClose}>
            Close
          </Button>
        </div>
      ) : null}
      {phase.kind === 'ended' ? (
        <div className="flex flex-col gap-3 py-4 text-sm" role="alert">
          <p>
            {phase.state === 'failed'
              ? "The payment didn't go through. Nothing was charged."
              : 'This payment page has closed. Start again to pay.'}
          </p>
          <Button variant="outline" className="self-end" onClick={onClose}>
            Close
          </Button>
        </div>
      ) : null}
    </ResponsiveDialog>
  );
}

type LoadStripe = NonNullable<CheckoutDialogProps['loadStripe']>;

/**
 * Stripe's form for one session, on the academy's own account with its own
 * publishable key (ADR-030). `stripeAccount` stays in the contract for a
 * session on another account, and is null for every academy today. Reused by the
 * standalone pay page the mobile app opens.
 */
export function CheckoutPanel({
  checkout,
  submitLabel,
  onConfirmed,
  onUseHostedPage,
  loadStripe = loadStripeJs,
}: {
  checkout: InPageCheckout;
  submitLabel: string;
  onConfirmed: () => void;
  /** Absent where Stripe's page can't be offered; the form then says to go back. */
  onUseHostedPage?: () => void;
  loadStripe?: LoadStripe;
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

  if (unavailable)
    return (
      <Fallback
        message="The payment form couldn't load here."
        onUseHostedPage={onUseHostedPage}
      />
    );
  return (
    <CheckoutElementsProvider stripe={stripe} options={options}>
      <InPageForm
        submitLabel={submitLabel}
        onConfirmed={onConfirmed}
        onUseHostedPage={onUseHostedPage}
      />
    </CheckoutElementsProvider>
  );
}

function InPageForm({
  submitLabel,
  onConfirmed,
  onUseHostedPage,
}: {
  submitLabel: string;
  onConfirmed: () => void;
  onUseHostedPage?: () => void;
}) {
  const result = useCheckoutElements();
  const [email, setEmail] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  if (result.type === 'loading')
    return (
      <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Loading the payment form…
      </p>
    );
  if (result.type === 'error')
    return <Fallback message={result.error.message} onUseHostedPage={onUseHostedPage} />;

  const { checkout } = result;
  // Stripe needs an email for the receipt when the session doesn't have one.
  const needsEmail = !checkout.email;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const confirmed = await checkout.confirm({
        redirect: 'if_required',
        ...(needsEmail ? { email: email.trim() } : {}),
      });
      if (confirmed.type === 'error') setError(confirmed.error.message);
      else onConfirmed();
    } catch {
      setError('That did not work. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
      {needsEmail ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="checkout-email">Email for your receipt</Label>
          <Input
            id="checkout-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
      ) : null}
      <PaymentElement />
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col-reverse items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
        {onUseHostedPage ? (
          <Button type="button" variant="link" className="px-0" onClick={onUseHostedPage}>
            Pay on Stripe&apos;s page instead
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          disabled={submitting || !checkout.canConfirm || (needsEmail && !email.trim())}
        >
          {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function Fallback({
  message,
  onUseHostedPage,
}: {
  message: string;
  onUseHostedPage?: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 py-4 text-sm" role="alert">
      <p>{message}</p>
      {onUseHostedPage ? (
        <Button className="self-end" onClick={onUseHostedPage}>
          Pay on Stripe&apos;s page instead
        </Button>
      ) : (
        <p className="text-muted-foreground">
          Go back to the app and try again. It will offer Stripe&apos;s page.
        </p>
      )}
    </div>
  );
}

/** The form in our own colours: Stripe draws it in an iframe, so it takes values, not CSS variables. */
export function themeAppearance(): Appearance {
  if (typeof window === 'undefined') return { theme: 'stripe' };
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim() || undefined;
  const variables: NonNullable<Appearance['variables']> = {};
  const set = (key: keyof typeof variables, value: string | undefined) => {
    if (value) (variables as Record<string, string>)[key] = value;
  };
  set('colorPrimary', token('--action'));
  set('colorText', token('--foreground'));
  set('colorDanger', token('--destructive'));
  set('borderRadius', token('--radius'));
  return { theme: 'stripe', variables };
}
