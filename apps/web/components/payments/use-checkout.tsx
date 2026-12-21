'use client';

import * as React from 'react';
import type { CheckoutStartVM, CheckoutStateVM } from '@iconicedu/shared-types';
import { toast } from '@iconicedu/ui-web';
import type { InPageCheckout } from '@iconicedu/web/lib/payments/checkout.api';
import { CheckoutDialog, type CheckoutDialogProps } from './checkout-dialog';

export type CheckoutRequest = {
  purpose: 'payment' | 'card';
  title: string;
  submitLabel: string;
  /** The same request for Stripe's hosted page, when the form can't be used. */
  hosted: () => Promise<CheckoutStartVM>;
  onSettled: (state: CheckoutStateVM) => void;
};

type Pending = CheckoutRequest & { checkout: InPageCheckout };

/**
 * Opens what the API returned (ADR-030): the form on our own page, or Stripe's
 * hosted page when the API answered `redirect`.
 */
export function useCheckout(navigate: (url: string) => void) {
  const [pending, setPending] = React.useState<Pending | null>(null);
  const open = React.useCallback(
    (start: CheckoutStartVM, request: CheckoutRequest) => {
      if (start.kind === 'redirect') navigate(start.url);
      else setPending({ ...request, checkout: start });
    },
    [navigate],
  );
  return { pending, open, close: () => setPending(null) };
}

export function PendingCheckoutDialog({
  pending,
  close,
  navigate,
  readState,
  ...rest
}: {
  pending: Pending | null;
  close: () => void;
  navigate: (url: string) => void;
  readState: (sessionId: string) => Promise<CheckoutStateVM>;
} & Pick<CheckoutDialogProps, 'pollMs' | 'settleTimeoutMs' | 'loadStripe'>) {
  return (
    <CheckoutDialog
      {...rest}
      checkout={pending?.checkout ?? null}
      purpose={pending?.purpose ?? 'payment'}
      title={pending?.title ?? 'Pay'}
      submitLabel={pending?.submitLabel ?? 'Pay'}
      readState={readState}
      onClose={close}
      onSettled={(state) => {
        close();
        pending?.onSettled(state);
      }}
      onUseHostedPage={() => {
        if (!pending) return;
        close();
        void pending.hosted().then(
          (start) => {
            if (start.kind === 'redirect') navigate(start.url);
          },
          () => toast.error("Stripe's payment page couldn't open. Try again."),
        );
      }}
    />
  );
}
