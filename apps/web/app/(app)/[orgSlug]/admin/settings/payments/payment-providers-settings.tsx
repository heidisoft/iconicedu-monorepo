'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { PaymentProviderVM, PaymentProvidersVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Loader2,
  Switch,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  PAYMENT_STATUS_LABELS,
  STRIPE_LINK_STORAGE_KEY,
  paymentProvidersApi,
  type PendingStripeLink,
} from '@iconicedu/web/lib/billing/payment-providers.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

type PaymentProvidersSettingsProps = {
  orgId: string;
  orgSlug: string;
  /** Leaves the app for Stripe. Replaceable in tests. */
  navigate?: (url: string) => void;
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: PaymentProvidersVM }
  | { kind: 'unavailable' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string };

const MAX_INSTRUCTIONS = 2000;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function statusVariant(status: PaymentProviderVM['status']) {
  if (status === 'active') return 'default' as const;
  if (status === 'restricted' || status === 'disconnected') return 'destructive' as const;
  return 'secondary' as const;
}

function StatusBadge({ provider }: { provider: PaymentProviderVM }) {
  return (
    <Badge variant={statusVariant(provider.status)}>
      {PAYMENT_STATUS_LABELS[provider.status]}
    </Badge>
  );
}

/** Billing staff: how this organization accepts family payments (ADR-008). */
export function PaymentProvidersSettings({
  orgId,
  orgSlug,
  navigate = (url) => window.location.assign(url),
}: PaymentProvidersSettingsProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const stripeReturn = searchParams.get('stripe');
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const api = React.useMemo(
    () => paymentProvidersApi(createApiClient(supabase), orgId),
    [orgId, supabase],
  );
  const settingsPath = `/${orgSlug}/admin/settings/payments`;

  const [state, setState] = React.useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [stripeReason, setStripeReason] = React.useState('');
  const [manualEnabled, setManualEnabled] = React.useState(false);
  const [instructions, setInstructions] = React.useState('');
  const [manualReason, setManualReason] = React.useState('');

  const load = React.useCallback(async () => {
    try {
      const data = await api.list();
      setState({ kind: 'ready', data });
      const manual = data.providers.find((provider) => provider.provider === 'manual');
      setManualEnabled(manual?.status === 'active');
      setInstructions(manual?.paymentInstructions ?? '');
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 404)
        setState({ kind: 'unavailable' });
      else if (error instanceof ApiHttpError && error.status === 403)
        setState({ kind: 'forbidden' });
      else
        setState({
          kind: 'error',
          message: errorMessage(error, 'Could not load payment settings.'),
        });
    }
  }, [api]);

  const run = React.useCallback(
    async (action: string, work: () => Promise<unknown>, success?: string) => {
      setBusy(action);
      try {
        await work();
        if (success) toast.success(success);
        return true;
      } catch (error) {
        toast.error(errorMessage(error, 'That did not work. Try again.'));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  // Coming back from Stripe: re-read the account so staff see where setup stands.
  React.useEffect(() => {
    void (async () => {
      if (stripeReturn === 'return') {
        await api.refreshStripe().catch(() => undefined);
        router.replace(settingsPath);
      } else if (stripeReturn === 'linked') {
        toast.success('Stripe account linked');
        router.replace(settingsPath);
      }
      await load();
    })();
    // Runs once per return from Stripe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripeReturn]);

  const startOnboarding = () =>
    run('onboarding', async () => {
      const { url } = await api.startStripeOnboarding({
        returnPath: `${settingsPath}?stripe=return`,
        refreshPath: `${settingsPath}?stripe=refresh`,
      });
      navigate(url);
    });

  const startLink = () =>
    run('link', async () => {
      const { url } = await api.startStripeOAuth();
      const pending: PendingStripeLink = { orgId, orgSlug, startedAt: Date.now() };
      window.sessionStorage.setItem(STRIPE_LINK_STORAGE_KEY, JSON.stringify(pending));
      navigate(url);
    });

  const refresh = () =>
    run(
      'refresh',
      async () => {
        await api.refreshStripe();
        await load();
      },
      'Stripe status updated',
    );

  const setStripeEnabled = (enabled: boolean) =>
    run(
      'toggle-stripe',
      async () => {
        await api.setStripeEnabled({ enabled, reason: stripeReason.trim() });
        setStripeReason('');
        await load();
      },
      enabled ? 'Card payments turned on' : 'Card payments turned off',
    );

  const saveManual = () =>
    run(
      'manual',
      async () => {
        await api.configureManual({
          enabled: manualEnabled,
          paymentInstructions: instructions.trim() || undefined,
          reason: manualReason.trim(),
        });
        setManualReason('');
        await load();
      },
      'Manual payments saved',
    );

  if (state.kind === 'loading')
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading payment settings...
        </CardContent>
      </Card>
    );

  if (state.kind !== 'ready')
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">
          {state.kind === 'unavailable'
            ? 'Payment settings are not available for this organisation yet.'
            : state.kind === 'forbidden'
              ? 'You need billing permission to manage payment settings. Ask the organisation owner.'
              : state.message}
        </CardContent>
      </Card>
    );

  const stripe = state.data.providers.find((provider) => provider.provider === 'stripe');
  const manual = state.data.providers.find((provider) => provider.provider === 'manual');
  const reasonReady = stripeReason.trim().length > 0;
  const manualDirty =
    manualEnabled !== (manual?.status === 'active') ||
    instructions.trim() !== (manual?.paymentInstructions ?? '');

  return (
    <div className="flex flex-col gap-6">
      {stripe ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Card payments with Stripe</CardTitle>
              <StatusBadge provider={stripe} />
            </div>
            <CardDescription>
              Families pay by card, Link and wallets, and can save a card for top-ups.
              Money goes to your organisation&apos;s own Stripe account; Stripe pays it
              out to your bank.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {!stripe.available ? (
              <p className="text-muted-foreground">
                Stripe is not set up on this server yet. Contact support to enable it.
              </p>
            ) : stripe.status === 'not_connected' || stripe.status === 'disconnected' ? (
              <>
                <p className="text-muted-foreground">
                  {stripe.status === 'disconnected'
                    ? 'Access to your Stripe account was revoked in Stripe. Connect again to take card payments.'
                    : 'Create a Stripe account for your organisation, or link the one you already use.'}
                </p>
                {stateRefreshHint(stripeReturn)}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={() => void startOnboarding()}
                    disabled={busy !== null}
                  >
                    {busy === 'onboarding' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : null}
                    Create a Stripe account
                  </Button>
                  {stripe.canLinkExistingAccount ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void startLink()}
                      disabled={busy !== null}
                    >
                      {busy === 'link' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : null}
                      Link an existing Stripe account
                    </Button>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <dl className="grid gap-2 sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Card payments</dt>
                    <dd>{stripe.chargesEnabled ? 'On' : 'Off'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      Payouts to your bank
                    </dt>
                    <dd>{stripe.payoutsEnabled ? 'On' : 'Off'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Stripe account</dt>
                    <dd className="font-mono text-xs">{stripe.externalAccountId}</dd>
                  </div>
                </dl>
                {stripe.requirementsDue.length > 0 ? (
                  <p className="text-muted-foreground">
                    Stripe needs {stripe.requirementsDue.length} more detail
                    {stripe.requirementsDue.length === 1 ? '' : 's'} before it can pay out
                    or keep taking payments.
                    {stripe.connectionMethod === 'oauth'
                      ? ' Finish them in your Stripe Dashboard.'
                      : ''}
                  </p>
                ) : null}
                {stateRefreshHint(stripeReturn)}
                <div className="flex flex-wrap gap-2">
                  {stripe.connectionMethod === 'created' &&
                  (stripe.status === 'pending' ||
                    stripe.status === 'restricted' ||
                    stripe.requirementsDue.length > 0) ? (
                    <Button
                      type="button"
                      onClick={() => void startOnboarding()}
                      disabled={busy !== null}
                    >
                      {busy === 'onboarding' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : null}
                      Continue Stripe setup
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void refresh()}
                    disabled={busy !== null}
                  >
                    {busy === 'refresh' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : null}
                    Refresh status
                  </Button>
                </div>
                <div className="flex flex-col gap-2 rounded-lg border p-4">
                  <Label htmlFor="stripe-reason">
                    {stripe.status === 'disabled'
                      ? 'Turn card payments back on'
                      : 'Turn card payments off'}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {stripe.status === 'disabled'
                      ? 'Families can pay by card again once Stripe allows it.'
                      : 'Families can no longer pay by card. Your Stripe account is not changed.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      id="stripe-reason"
                      className="min-w-0 flex-1"
                      value={stripeReason}
                      maxLength={500}
                      placeholder="Reason (kept in the billing audit log)"
                      onChange={(event) => setStripeReason(event.target.value)}
                      disabled={busy !== null}
                    />
                    <Button
                      type="button"
                      variant={stripe.status === 'disabled' ? 'default' : 'destructive'}
                      onClick={() => void setStripeEnabled(stripe.status === 'disabled')}
                      disabled={busy !== null || !reasonReady}
                    >
                      {busy === 'toggle-stripe' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : null}
                      {stripe.status === 'disabled' ? 'Turn on' : 'Turn off'}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {manual ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Bank transfer, cash and phone payments</CardTitle>
              <StatusBadge provider={manual} />
            </div>
            <CardDescription>
              Families pay you directly and billing staff record each payment when it
              arrives. Nothing is charged automatically, and lesson-credit bookings wait
              for staff to confirm the payment.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
              <Label htmlFor="manual-enabled" className="text-sm font-medium">
                Accept manual payments
              </Label>
              <Switch
                id="manual-enabled"
                checked={manualEnabled}
                onCheckedChange={setManualEnabled}
                disabled={busy !== null}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="manual-instructions">What families see when paying</Label>
              <Textarea
                id="manual-instructions"
                value={instructions}
                maxLength={MAX_INSTRUCTIONS}
                rows={4}
                placeholder="Bank name, account number, and the reference families should use"
                onChange={(event) => setInstructions(event.target.value)}
                disabled={busy !== null}
              />
              <p className="text-xs text-muted-foreground">
                {instructions.length}/{MAX_INSTRUCTIONS}. Required while manual payments
                are on.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Input
                aria-label="Reason for this change"
                className="min-w-0 flex-1"
                value={manualReason}
                maxLength={500}
                placeholder="Reason (kept in the billing audit log)"
                onChange={(event) => setManualReason(event.target.value)}
                disabled={busy !== null}
              />
              <Button
                type="button"
                onClick={() => void saveManual()}
                disabled={
                  busy !== null ||
                  !manualDirty ||
                  !manualReason.trim() ||
                  (manualEnabled && !instructions.trim())
                }
              >
                {busy === 'manual' ? <Loader2 className="size-4 animate-spin" /> : null}
                Save
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function stateRefreshHint(stripeReturn: string | null) {
  return stripeReturn === 'refresh' ? (
    <p className="text-muted-foreground">
      The Stripe setup link expired. Continue setup to get a new one.
    </p>
  ) : null;
}
