'use client';

import * as React from 'react';
import type { PaymentProvidersVM } from '@iconicedu/shared-types';
import { Button, Loader2, toast } from '@iconicedu/ui-web';
import { CreditCard } from 'lucide-react';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import { paymentProvidersApi } from '@iconicedu/web/lib/billing/payment-providers.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { PaymentFormCheck } from '@iconicedu/web/components/payments/payment-form-check';
import type { CheckoutDialogProps } from '@iconicedu/web/components/payments/checkout-dialog';
import type { InPageCheckout } from '@iconicedu/web/lib/payments/checkout.api';
import { ManualPaymentsCard, type ManualPaymentsInput } from './manual-payments-card';
import {
  ActionMessage,
  PaymentMethodCard,
  ReasonAction,
  type ActionResult,
} from './payment-method-ui';
import { StripeApiKeyPanel } from './stripe-api-key-panel';

type PaymentProvidersSettingsProps = {
  orgId: string;
  orgSlug: string;
  /** Loads Stripe.js for the payment form test. Replaceable in tests. */
  loadStripe?: CheckoutDialogProps['loadStripe'];
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: PaymentProvidersVM }
  | { kind: 'unavailable' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Billing staff: how this organization accepts family payments (ADR-008). */
export function PaymentProvidersSettings({
  orgId,
  orgSlug,
  loadStripe,
}: PaymentProvidersSettingsProps) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const api = React.useMemo(
    () => paymentProvidersApi(createApiClient(supabase), orgId),
    [orgId, supabase],
  );

  const [state, setState] = React.useState<LoadState>({ kind: 'loading' });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ActionResult | null>(null);
  const [formTest, setFormTest] = React.useState<InPageCheckout | null>(null);

  const load = React.useCallback(async () => {
    try {
      setState({ kind: 'ready', data: await api.list() });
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
      setResult(null);
      try {
        await work();
        if (success) {
          toast.success(success);
          setResult({ action, ok: true, message: success });
        }
        return true;
      } catch (error) {
        const message = errorMessage(error, 'That did not work. Try again.');
        toast.error(message);
        setResult({ action, ok: false, message });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  // Coming back from Stripe: re-read the account so staff see where setup stands.
  React.useEffect(() => {
    void load();
  }, [load]);

  const refresh = () =>
    run(
      'refresh',
      async () => {
        await api.refreshStripe();
        await load();
      },
      'Stripe status updated',
    );

  const testPaymentForm = () =>
    run('form-test', async () => {
      setFormTest(null);
      const start = await api.testPaymentForm();
      if (start.kind !== 'in_page') throw new Error('The payment form is not available.');
      setFormTest(start);
    });

  const setStripeEnabled = (enabled: boolean, reason: string) =>
    run(
      'toggle-stripe',
      async () => {
        await api.setStripeEnabled({ enabled, reason });
        await load();
      },
      enabled ? 'Card payments turned on' : 'Card payments turned off',
    );

  const connectApiKey = (input: Parameters<typeof api.connectStripeApiKey>[0]) =>
    run(
      'api-key',
      async () => {
        await api.connectStripeApiKey(input);
        await load();
      },
      'Stripe connected with your key',
    );

  const setPublishableKey = (input: { publishableKey: string | null; reason: string }) =>
    run(
      'publishable-key',
      async () => {
        await api.setStripePublishableKey(input);
        await load();
      },
      input.publishableKey
        ? 'Families can now pay on your page'
        : 'Publishable key removed',
    );

  const removeApiKey = (reason: string) =>
    run(
      'remove-key',
      async () => {
        await api.removeStripeApiKey({ reason });
        await load();
      },
      'Stripe key removed',
    );

  const saveManual = (input: ManualPaymentsInput) =>
    run(
      'manual',
      async () => {
        await api.configureManual(input);
        await load();
      },
      input.enabled
        ? 'Saved. Families can pay by bank transfer, cash or phone.'
        : 'Saved. Manual payments are off, so families don’t see them.',
    );

  if (state.kind === 'loading')
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading payment settings…</span>
        <AdminFieldsCardSkeleton fields={4} />
      </div>
    );

  if (state.kind !== 'ready')
    return (
      <AdminEmptyState
        title={
          state.kind === 'unavailable'
            ? 'Payment settings aren’t available yet'
            : state.kind === 'forbidden'
              ? 'You need the billing permission'
              : 'Payment settings didn’t load'
        }
        description={
          state.kind === 'unavailable'
            ? 'Payment settings are not available for this organisation yet.'
            : state.kind === 'forbidden'
              ? 'You need billing permission to manage payment settings. Ask the organisation owner.'
              : state.message
        }
      />
    );

  const stripe = state.data.providers.find((provider) => provider.provider === 'stripe');
  const manual = state.data.providers.find((provider) => provider.provider === 'manual');
  const connected =
    stripe && stripe.status !== 'not_connected' && stripe.status !== 'disconnected';
  const off = stripe?.status === 'disabled';

  return (
    <div className="flex flex-col gap-6">
      {stripe ? (
        <PaymentMethodCard
          icon={CreditCard}
          accent="bg-accent-periwinkle text-accent-periwinkle-foreground"
          title="Card payments with Stripe"
          description="Families pay by card, Link and wallets, and can save a card for top-ups. Money goes to your organisation’s own Stripe account; Stripe pays it out to your bank."
          provider={stripe}
        >
          <ActionMessage
            result={result}
            // A refused key is explained beside the button that sent it.
            actions={[
              'refresh',
              'form-test',
              'toggle-stripe',
              'remove-key',
              ...(result?.ok ? ['api-key'] : []),
            ]}
          />
          {connected ? (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <Stat label="Card payments">{stripe.chargesEnabled ? 'On' : 'Off'}</Stat>
                <Stat label="Payouts to your bank">
                  {stripe.payoutsEnabled ? 'On' : 'Off'}
                </Stat>
                <Stat label="Stripe account">
                  <span className="break-all font-mono text-xs">
                    {stripe.externalAccountId}
                  </span>
                </Stat>
              </dl>
              {stripe.requirementsDue.length > 0 ? (
                <p className="rounded-xl bg-warning/10 px-4 py-3 text-warning">
                  Stripe needs {stripe.requirementsDue.length} more detail
                  {stripe.requirementsDue.length === 1 ? '' : 's'} before it can pay out
                  or keep taking payments. Finish them in your Stripe Dashboard.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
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
                {stripe.publishableKeySet ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void testPaymentForm()}
                    disabled={busy !== null}
                  >
                    {busy === 'form-test' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : null}
                    Test the payment form
                  </Button>
                ) : null}
              </div>
              {formTest ? (
                <PaymentFormCheck
                  key={formTest.sessionId}
                  checkout={formTest}
                  loadStripe={loadStripe}
                  onClose={() => setFormTest(null)}
                />
              ) : null}
            </>
          ) : stripe.status === 'disconnected' ? (
            <p className="rounded-xl bg-warning/10 px-4 py-3 text-warning">
              Stripe no longer accepts your key, or it was removed. Connect again with
              your own API key to take card payments.
            </p>
          ) : null}
          <StripeApiKeyPanel
            // A new connection or a removed key starts the panel afresh.
            key={connected ? 'connected' : 'connect'}
            orgSlug={orgSlug}
            stripe={stripe}
            busy={busy}
            result={result}
            onConnect={connectApiKey}
            onSetPublishableKey={setPublishableKey}
          />
          {connected ? (
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border/60 pt-5">
              <div className="min-w-0">
                <p className="font-medium">
                  {off ? 'Card payments are turned off' : 'Stop taking card payments'}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {off
                    ? 'Turn them back on, or remove the key to disconnect Stripe.'
                    : 'Turn them off for now, or remove the key to disconnect Stripe.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {stripe.connectionMethod === 'api_key' ? (
                  <ReasonAction
                    label="Remove key"
                    title="Remove the Stripe key?"
                    description="Families can no longer pay by card until you connect a key again. Your Stripe account is not changed."
                    confirmLabel="Remove key"
                    destructive
                    disabled={busy !== null}
                    onConfirm={removeApiKey}
                  />
                ) : null}
                <ReasonAction
                  label={off ? 'Turn on' : 'Turn off'}
                  title={off ? 'Turn card payments back on?' : 'Turn card payments off?'}
                  description={
                    off
                      ? 'Families can pay by card again once Stripe allows it.'
                      : 'Families can no longer pay by card. Your key stays saved and your Stripe account is not changed.'
                  }
                  confirmLabel={off ? 'Turn on' : 'Turn off'}
                  destructive={!off}
                  disabled={busy !== null}
                  onConfirm={(reason) => setStripeEnabled(Boolean(off), reason)}
                />
              </div>
            </div>
          ) : null}
        </PaymentMethodCard>
      ) : null}

      {manual ? (
        <ManualPaymentsCard
          manual={manual}
          busy={busy}
          result={result}
          onSave={saveManual}
        />
      ) : null}
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-muted/50 px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium">{children}</dd>
    </div>
  );
}
