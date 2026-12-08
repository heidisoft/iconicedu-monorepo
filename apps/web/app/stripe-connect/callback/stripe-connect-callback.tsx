'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle, Loader2 } from '@iconicedu/ui-web';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  STRIPE_LINK_STORAGE_KEY,
  paymentProvidersApi,
  readPendingStripeLink,
} from '@iconicedu/web/lib/billing/payment-providers.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type Outcome =
  | { kind: 'working' }
  | { kind: 'failed'; message: string; settingsPath: string | null };

/** Finishes linking an existing Stripe account, then returns to payment settings. */
export function StripeConnectCallback() {
  const router = useRouter();
  const params = useSearchParams();
  const [outcome, setOutcome] = React.useState<Outcome>({ kind: 'working' });
  const started = React.useRef(false);

  React.useEffect(() => {
    // Codes are single-use: never send one twice (React may run effects twice in development).
    if (started.current) return;
    started.current = true;

    const pending = readPendingStripeLink(window.sessionStorage);
    window.sessionStorage.removeItem(STRIPE_LINK_STORAGE_KEY);
    const settingsPath = pending ? `/${pending.orgSlug}/admin/settings/payments` : null;
    const code = params.get('code');
    const state = params.get('state');
    const stripeError = params.get('error');

    if (!pending) {
      setOutcome({
        kind: 'failed',
        message:
          'This link has expired or was opened in another browser. Start linking again from payment settings.',
        settingsPath,
      });
      return;
    }
    if (stripeError || !code || !state) {
      setOutcome({
        kind: 'failed',
        message:
          stripeError === 'access_denied'
            ? 'Linking was cancelled in Stripe. Nothing was changed.'
            : 'Stripe did not finish linking. Start again from payment settings.',
        settingsPath,
      });
      return;
    }

    const api = paymentProvidersApi(
      createApiClient(createSupabaseBrowserClient()),
      pending.orgId,
    );
    api
      .completeStripeOAuth({ code, state })
      .then(() => router.replace(`${settingsPath}?stripe=linked`))
      .catch((error: unknown) =>
        setOutcome({
          kind: 'failed',
          message:
            error instanceof Error && error.message
              ? error.message
              : 'Stripe did not accept this link. Start again from payment settings.',
          settingsPath,
        }),
      );
  }, [params, router]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          {outcome.kind === 'working'
            ? 'Linking your Stripe account'
            : 'Stripe not linked'}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {outcome.kind === 'working' ? (
          <p className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            One moment...
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <p>{outcome.message}</p>
            {outcome.settingsPath ? (
              <Link className="text-primary underline" href={outcome.settingsPath}>
                Back to payment settings
              </Link>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
