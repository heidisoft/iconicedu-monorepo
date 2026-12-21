'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { PaymentProviderVM, PaymentProvidersVM } from '@iconicedu/shared-types';
import {
  Badge,
  Button,
  Input,
  Loader2,
  Switch,
  Textarea,
  toast,
} from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormActions,
  AdminSubmitButton,
  AdminSwitchField,
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  AdminEditorCard,
  AdminEditorPanel,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { AdminEmptyState } from '@iconicedu/web/components/admin/admin-table-card';
import { ApiHttpError, createApiClient } from '@iconicedu/web/lib/api/http-client';
import {
  PAYMENT_STATUS_LABELS,
  STRIPE_LINK_STORAGE_KEY,
  paymentProvidersApi,
  type PendingStripeLink,
} from '@iconicedu/web/lib/billing/payment-providers.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { PaymentFormCheck } from '@iconicedu/web/components/payments/payment-form-check';
import type { CheckoutDialogProps } from '@iconicedu/web/components/payments/checkout-dialog';
import type { InPageCheckout } from '@iconicedu/web/lib/payments/checkout.api';
import { StripeApiKeyPanel } from './stripe-api-key-panel';

type PaymentProvidersSettingsProps = {
  orgId: string;
  orgSlug: string;
  /** Leaves the app for Stripe. Replaceable in tests. */
  navigate?: (url: string) => void;
  /** Loads Stripe.js for the payment form test. Replaceable in tests. */
  loadStripe?: CheckoutDialogProps['loadStripe'];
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
  loadStripe,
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
  const [formTest, setFormTest] = React.useState<InPageCheckout | null>(null);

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

  const testPaymentForm = () =>
    run('form-test', async () => {
      setFormTest(null);
      const start = await api.testPaymentForm();
      if (start.kind !== 'in_page') throw new Error('The payment form is not available.');
      setFormTest(start);
    });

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
  const reasonReady = stripeReason.trim().length > 0;
  const manualDirty =
    manualEnabled !== (manual?.status === 'active') ||
    instructions.trim() !== (manual?.paymentInstructions ?? '');

  return (
    <AdminEditorPanel
      title="Payment methods"
      description="How families pay you. Turn each method on or off; changes are recorded in the billing audit log."
    >
      {stripe ? (
        <AdminEditorCard
          title="Card payments with Stripe"
          description="Families pay by card, Link and wallets, and can save a card for top-ups. Money goes to your organisation’s own Stripe account; Stripe pays it out to your bank."
          actions={<StatusBadge provider={stripe} />}
          bodyClassName="flex flex-col gap-4 text-sm"
        >
          {stripe.status === 'not_connected' || stripe.status === 'disconnected' ? (
            <>
              <p className="text-muted-foreground">
                {stripe.status === 'disconnected'
                  ? 'Stripe access was revoked or your key was removed. Connect again to take card payments.'
                  : stripe.connectAvailable
                    ? 'Create a Stripe account for your organisation, link the one you already use, or connect with your own Stripe API key.'
                    : 'Connect your organisation’s Stripe account with your own API key.'}
              </p>
              {stateRefreshHint(stripeReturn)}
              {stripe.connectAvailable ? (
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
              ) : null}
              <StripeApiKeyPanel
                orgSlug={orgSlug}
                stripe={stripe}
                busy={busy}
                onConnect={connectApiKey}
                onRemove={removeApiKey}
                onSetPublishableKey={setPublishableKey}
              />
            </>
          ) : (
            <>
              <dl className="grid gap-2 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">Card payments</dt>
                  <dd>{stripe.chargesEnabled ? 'On' : 'Off'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Payouts to your bank</dt>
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
                  {stripe.connectionMethod === 'oauth' ||
                  stripe.connectionMethod === 'api_key'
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
                {stripe.connectionMethod !== 'api_key' || stripe.publishableKeySet ? (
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
              {stripe.connectionMethod === 'api_key' ? (
                <StripeApiKeyPanel
                  orgSlug={orgSlug}
                  stripe={stripe}
                  busy={busy}
                  onConnect={connectApiKey}
                  onRemove={removeApiKey}
                  onSetPublishableKey={setPublishableKey}
                />
              ) : null}
              <form
                className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void setStripeEnabled(stripe.status === 'disabled');
                }}
              >
                <div className={adminFieldRowClass}>
                  <AdminField
                    id="stripe-reason"
                    label={
                      stripe.status === 'disabled'
                        ? 'Reason for turning card payments back on'
                        : 'Reason for turning card payments off'
                    }
                    description={
                      stripe.status === 'disabled'
                        ? 'Families can pay by card again once Stripe allows it. Kept in the billing audit log.'
                        : 'Families can no longer pay by card. Your Stripe account is not changed. Kept in the billing audit log.'
                    }
                    required
                    className="flex-1"
                  >
                    <Input
                      id="stripe-reason"
                      value={stripeReason}
                      maxLength={500}
                      required
                      onChange={(event) => setStripeReason(event.target.value)}
                      disabled={busy !== null}
                    />
                  </AdminField>
                  <AdminSubmitButton
                    variant={stripe.status === 'disabled' ? 'default' : 'destructive'}
                    pending={busy === 'toggle-stripe'}
                    disabled={busy !== null || !reasonReady}
                  >
                    {stripe.status === 'disabled' ? 'Turn on' : 'Turn off'}
                  </AdminSubmitButton>
                </div>
              </form>
            </>
          )}
        </AdminEditorCard>
      ) : null}

      {manual ? (
        <AdminEditorCard
          title="Bank transfer, cash and phone payments"
          description="Families pay you directly and billing staff record each payment when it arrives. Nothing is charged automatically, and lesson-credit bookings wait for staff to confirm the payment."
          actions={<StatusBadge provider={manual} />}
        >
          <form
            className="flex flex-col gap-4"
            aria-label="Manual payments"
            onSubmit={(event) => {
              event.preventDefault();
              void saveManual();
            }}
          >
            <AdminSwitchField id="manual-enabled" label="Accept manual payments">
              <Switch
                id="manual-enabled"
                checked={manualEnabled}
                onCheckedChange={setManualEnabled}
                disabled={busy !== null}
              />
            </AdminSwitchField>
            <AdminField
              id="manual-instructions"
              label="What families see when paying"
              description={
                <>
                  {instructions.length}/{MAX_INSTRUCTIONS}. Required while manual payments
                  are on.
                </>
              }
            >
              <Textarea
                id="manual-instructions"
                value={instructions}
                maxLength={MAX_INSTRUCTIONS}
                rows={4}
                placeholder="Bank name, account number, and the reference families should use"
                onChange={(event) => setInstructions(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
            <AdminField
              id="manual-reason"
              label="Reason for this change"
              description="Kept in the billing audit log."
              required
            >
              <Input
                id="manual-reason"
                value={manualReason}
                maxLength={500}
                required
                onChange={(event) => setManualReason(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
            <AdminFormActions>
              <AdminSubmitButton
                pending={busy === 'manual'}
                disabled={
                  busy !== null ||
                  !manualDirty ||
                  !manualReason.trim() ||
                  (manualEnabled && !instructions.trim())
                }
              >
                Save
              </AdminSubmitButton>
            </AdminFormActions>
          </form>
        </AdminEditorCard>
      ) : null}
    </AdminEditorPanel>
  );
}

function stateRefreshHint(stripeReturn: string | null) {
  return stripeReturn === 'refresh' ? (
    <p className="text-muted-foreground">
      The Stripe setup link expired. Continue setup to get a new one.
    </p>
  ) : null;
}
