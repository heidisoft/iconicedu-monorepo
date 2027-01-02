'use client';

import * as React from 'react';
import type { CheckoutStateVM } from '@iconicedu/shared-types';
import { Button } from '@iconicedu/ui-web';
import {
  checkoutDescription,
  CheckoutSteps,
  type CheckoutStepsProps,
} from './checkout-dialog';
import { openHostedCheckout, type PendingCheckout } from './use-checkout';

/**
 * The payment form in the page itself, under what it pays for (ADR-030). It comes
 * into view and takes focus when it opens. Cancel goes until Stripe has the payment.
 */
export function InlineCheckout({
  pending,
  close,
  navigate,
  readState,
  onConfirming,
  onEnded,
  cancelLabel = 'Cancel',
  ...rest
}: {
  pending: PendingCheckout;
  close: () => void;
  navigate: (url: string) => void;
  readState: (sessionId: string) => Promise<CheckoutStateVM>;
  cancelLabel?: string;
} & Pick<
  CheckoutStepsProps,
  'onConfirming' | 'onEnded' | 'pollMs' | 'settleTimeoutMs' | 'loadStripe'
>) {
  const headingId = React.useId();
  const section = React.useRef<HTMLElement>(null);
  const [confirming, setConfirming] = React.useState(false);
  const { sessionId } = pending.checkout;

  React.useEffect(() => {
    setConfirming(false);
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [sessionId]);

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="scroll-m-6 rounded-2xl border border-border bg-background p-4 outline-none sm:p-5"
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 id={headingId} className="font-semibold">
            {pending.title}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {checkoutDescription(pending.purpose)}
          </p>
        </div>
        {confirming ? null : (
          <Button size="sm" variant="ghost" className="shrink-0" onClick={close}>
            {cancelLabel}
          </Button>
        )}
      </div>
      <CheckoutSteps
        {...rest}
        key={sessionId}
        checkout={pending.checkout}
        purpose={pending.purpose}
        submitLabel={pending.submitLabel}
        readState={readState}
        onConfirming={() => {
          setConfirming(true);
          onConfirming?.();
        }}
        onEnded={onEnded}
        onClose={close}
        onSettled={(state) => {
          close();
          pending.onSettled(state);
        }}
        onUseHostedPage={() => {
          close();
          openHostedCheckout(pending, navigate);
        }}
      />
    </section>
  );
}
