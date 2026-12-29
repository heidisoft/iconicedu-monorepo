'use client';

import * as React from 'react';
import {
  STRIPE_API_KEY_WEBHOOK_EVENTS,
  type ConnectStripeApiKeyPayload,
  type PaymentProviderVM,
} from '@iconicedu/shared-types';
import { Badge, Button, Input } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormActions,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import {
  canRegisterWebhook,
  stripeAccountWebhookUrl,
} from '@iconicedu/web/lib/billing/payment-providers.api';
import { ActionMessage, focusField, type ActionResult } from './payment-method-ui';

/**
 * Self-serve Stripe with the organization's own key (ADR-011). Staff paste a
 * secret or restricted key from their Stripe Dashboard. When the API is on a
 * public https address it registers the webhook itself; otherwise staff add a
 * signing secret for the webhook URL shown here. The key is never shown again,
 * only a masked hint.
 */
export function StripeApiKeyPanel({
  orgSlug,
  stripe,
  busy,
  result,
  onConnect,
  onSetPublishableKey,
}: {
  orgSlug: string;
  stripe: PaymentProviderVM;
  busy: string | null;
  result: ActionResult | null;
  onConnect: (input: ConnectStripeApiKeyPayload) => Promise<boolean>;
  onSetPublishableKey: (input: {
    publishableKey: string | null;
    reason: string;
  }) => Promise<boolean>;
}) {
  const connected =
    stripe.connectionMethod === 'api_key' && stripe.status !== 'disconnected';
  const webhookUrl = stripeAccountWebhookUrl(orgSlug);
  const autoWebhook = canRegisterWebhook(webhookUrl);
  const [editing, setEditing] = React.useState(!connected);
  const [apiKey, setApiKey] = React.useState('');
  const [webhookSecret, setWebhookSecret] = React.useState('');
  const [publishableKey, setPublishableKey] = React.useState('');
  const [reason, setReason] = React.useState('');
  const keyLooksRight = /^(sk|rk)_(live|test)_\S{16,}$/.test(apiKey.trim());
  const needsSecret = !autoWebhook;
  const publishableError = publishableKeyError(publishableKey, apiKey);
  const [tried, setTried] = React.useState(false);
  const secretRight = webhookSecret.trim().startsWith('whsec_');
  const errors = {
    'stripe-api-key':
      (apiKey || tried) && !keyLooksRight
        ? apiKey.trim()
          ? 'Use a key starting with sk_ or rk_. Publishable keys (pk_) will not work.'
          : 'Paste your secret or restricted key.'
        : undefined,
    'stripe-webhook-secret':
      (webhookSecret || (tried && needsSecret)) && !secretRight
        ? 'Paste the signing secret. It starts with whsec_.'
        : undefined,
    'stripe-publishable-key': publishableError ?? undefined,
    'stripe-connect-reason':
      tried && !reason.trim() ? 'Say why you’re connecting this key.' : undefined,
  };

  const failed = result?.action === 'api-key' && !result.ok;

  const submit = async () => {
    setTried(true);
    const problem = !keyLooksRight
      ? 'stripe-api-key'
      : (needsSecret || webhookSecret.trim()) && !secretRight
        ? 'stripe-webhook-secret'
        : publishableError
          ? 'stripe-publishable-key'
          : !reason.trim()
            ? 'stripe-connect-reason'
            : null;
    if (problem) {
      focusField(problem);
      return;
    }
    const ok = await onConnect({
      apiKey: apiKey.trim(),
      reason: reason.trim(),
      ...(publishableKey.trim() ? { publishableKey: publishableKey.trim() } : {}),
      ...(webhookSecret.trim()
        ? { webhookSecret: webhookSecret.trim() }
        : autoWebhook && webhookUrl
          ? { webhookUrl }
          : {}),
    });
    // The key leaves the page either way: it is never kept in the browser.
    setApiKey('');
    setWebhookSecret('');
    setTried(false);
    if (ok) {
      setReason('');
      setPublishableKey('');
      setEditing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {connected ? 'Your Stripe key' : 'Connect your Stripe account'}
        </h3>
        {connected ? (
          <div className="flex gap-2">
            <Badge variant="secondary" className="font-mono">
              {stripe.apiKeyHint}
            </Badge>
            <Badge variant={stripe.livemode ? 'default' : 'outline'}>
              {stripe.livemode ? 'Live' : 'Test mode'}
            </Badge>
          </div>
        ) : null}
      </div>
      {connected && !editing ? (
        <>
          <p className="text-muted-foreground">
            Payments go straight to your Stripe account using your key.{' '}
            {stripe.webhookManaged
              ? 'We registered the webhook on your account.'
              : 'Stripe sends payment updates to the webhook you set up.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null}
              onClick={() => setEditing(true)}
            >
              Replace key
            </Button>
          </div>
          <PublishableKeyForm
            stripe={stripe}
            busy={busy}
            result={result}
            onSave={onSetPublishableKey}
          />
        </>
      ) : (
        <form
          className="flex flex-col gap-6"
          aria-label="Connect with your own Stripe key"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Step
            number={1}
            title="Add your Stripe key"
            hint="In your Stripe Dashboard, open Developers → API keys and create a restricted key, or use your secret key."
          >
            <AdminField
              id="stripe-api-key"
              label="Secret or restricted key"
              required
              error={errors['stripe-api-key']}
            >
              <Input
                id="stripe-api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="rk_live_… or sk_live_…"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                What a restricted key needs
              </summary>
              <p className="mt-2 text-muted-foreground">
                Write access to Checkout Sessions, Payment Intents, Setup Intents, Payment
                Methods, Customers, Refunds and Webhook Endpoints, and read access to your
                account, balance and payouts.
              </p>
            </details>
          </Step>
          <Step
            number={2}
            title="Let Stripe tell us about payments"
            hint={
              autoWebhook ? (
                'We will register this webhook on your Stripe account.'
              ) : (
                <>
                  Add this endpoint in Stripe (Developers → Webhooks), or forward to it
                  with <code>stripe listen</code>, then paste its signing secret.
                </>
              )
            }
          >
            <div className="flex flex-col gap-2 rounded-xl bg-muted/50 p-4">
              {webhookUrl ? (
                <>
                  <code className="break-all font-mono text-xs">{webhookUrl}</code>
                  <p className="text-xs text-muted-foreground">
                    It uses your organisation&apos;s web address. If that changes, save
                    your key again so the webhook follows.
                  </p>
                </>
              ) : (
                <p className="text-destructive">The API address is not configured.</p>
              )}
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">
                  Events to send
                </summary>
                <ul className="mt-1 list-disc pl-5 font-mono">
                  {STRIPE_API_KEY_WEBHOOK_EVENTS.map((event) => (
                    <li key={event}>{event}</li>
                  ))}
                </ul>
              </details>
            </div>
            <AdminField
              id="stripe-webhook-secret"
              label="Webhook signing secret"
              description={
                autoWebhook ? 'Only if you set up the webhook yourself.' : undefined
              }
              required={needsSecret}
              error={errors['stripe-webhook-secret']}
            >
              <Input
                id="stripe-webhook-secret"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="whsec_…"
                value={webhookSecret}
                onChange={(event) => setWebhookSecret(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
          </Step>
          <Step
            number={3}
            title="Finish"
            hint="We check the key with Stripe before saving it."
          >
            <AdminField
              id="stripe-publishable-key"
              label="Publishable key"
              description="Optional. From the same page (pk_…). With it, families pay on IconicEdu's own page instead of Stripe's."
              error={errors['stripe-publishable-key']}
            >
              <Input
                id="stripe-publishable-key"
                autoComplete="off"
                spellCheck={false}
                placeholder="pk_live_…"
                value={publishableKey}
                onChange={(event) => setPublishableKey(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
            <AdminField
              id="stripe-connect-reason"
              label="Reason for connecting with your key"
              description="Kept in the billing audit log."
              required
              error={errors['stripe-connect-reason']}
            >
              <Input
                id="stripe-connect-reason"
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
          </Step>
          {failed ? (
            <div className="flex flex-col gap-2">
              <ActionMessage result={result} actions={['api-key']} />
              <p className="text-muted-foreground">
                Nothing was saved. For safety we cleared the key and signing secret, so
                paste them again.
              </p>
            </div>
          ) : null}
          <AdminFormActions divider>
            {connected ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            ) : null}
            <AdminSubmitButton
              pending={busy === 'api-key'}
              pendingLabel="Checking with Stripe"
              disabled={busy !== null}
            >
              {connected ? 'Save new key' : 'Connect with my key'}
            </AdminSubmitButton>
          </AdminFormActions>
        </form>
      )}
    </div>
  );
}

/** One numbered part of connecting Stripe: what to do on the left, its fields beside it. */
function Step({
  number,
  title,
  hint,
  children,
}: {
  number: number;
  title: string;
  hint: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-4 border-t border-border/60 pt-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8">
      <div className="flex gap-3">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary"
        >
          {number}
        </span>
        <div className="min-w-0">
          <h4 className="pt-1 font-medium">{title}</h4>
          <p className="mt-1 text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </div>
  );
}

/** A publishable key that can't work: not a pk_ key, or the other mode than the secret key. */
function publishableKeyError(value: string, secretKey: string | null) {
  const key = value.trim();
  if (!key) return null;
  if (!/^pk_(live|test)_\S{16,}$/.test(key))
    return 'Use the publishable key, starting with pk_live_ or pk_test_.';
  const secret = secretKey?.trim() ?? '';
  const secretMode = /^(sk|rk)_live_/.test(secret)
    ? 'live'
    : /^(sk|rk)_test_/.test(secret)
      ? 'test'
      : null;
  if (secretMode && !key.startsWith(`pk_${secretMode}_`))
    return `Your secret key is a ${secretMode} key, so use pk_${secretMode}_.`;
  return null;
}

/**
 * Own key, connected: the publishable key the payment form on IconicEdu's
 * page loads with (ADR-030). Without one, families pay on Stripe's page.
 */
function PublishableKeyForm({
  stripe,
  busy,
  result,
  onSave,
}: {
  stripe: PaymentProviderVM;
  busy: string | null;
  result: ActionResult | null;
  onSave: (input: { publishableKey: string | null; reason: string }) => Promise<boolean>;
}) {
  const [key, setKey] = React.useState('');
  const [reason, setReason] = React.useState('');
  const mode =
    stripe.livemode === null || stripe.livemode === undefined
      ? null
      : stripe.livemode
        ? 'live'
        : 'test';
  const [tried, setTried] = React.useState<'save' | 'remove' | null>(null);
  const error =
    publishableKeyError(key, mode ? `sk_${mode}_` : null) ??
    (tried === 'save' && !key.trim() ? 'Paste your publishable key.' : null);
  const reasonMissing = tried !== null && !reason.trim();
  const save = (publishableKey: string | null) => {
    setTried(publishableKey === null ? 'remove' : 'save');
    if (
      publishableKey !== null &&
      (!publishableKey ||
        publishableKeyError(publishableKey, mode ? `sk_${mode}_` : null))
    )
      return focusField('stripe-saved-publishable-key');
    if (!reason.trim()) return focusField('stripe-publishable-key-reason');
    void onSave({ publishableKey, reason: reason.trim() }).then((ok) => {
      if (ok) {
        setKey('');
        setReason('');
        setTried(null);
      }
    });
  };

  return (
    <form
      className="flex flex-col gap-4 rounded-xl bg-muted/50 p-4 sm:p-5"
      noValidate
      aria-label="Payment form on your page"
      onSubmit={(event) => {
        event.preventDefault();
        save(key.trim());
      }}
    >
      <p className="font-medium">Payment form on your page</p>
      <p className="text-muted-foreground">
        {stripe.publishableKeySet
          ? "Families pay on IconicEdu's own page. Replace the publishable key here if you roll it."
          : "Families pay on Stripe's page. Add your publishable key (pk_…) so they can pay here instead."}
      </p>
      <AdminField
        id="stripe-saved-publishable-key"
        label={stripe.publishableKeySet ? 'New publishable key' : 'Publishable key'}
        error={error ?? undefined}
      >
        <Input
          id="stripe-saved-publishable-key"
          autoComplete="off"
          spellCheck={false}
          placeholder={mode ? `pk_${mode}_…` : 'pk_live_…'}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          disabled={busy !== null}
        />
      </AdminField>
      <AdminField
        id="stripe-publishable-key-reason"
        label="Reason"
        description="Kept in the billing audit log."
        required
        error={reasonMissing ? 'Say why you’re changing this.' : undefined}
      >
        <Input
          id="stripe-publishable-key-reason"
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          disabled={busy !== null}
        />
      </AdminField>
      <ActionMessage result={result} actions={['publishable-key']} />
      <AdminFormActions>
        {stripe.publishableKeySet ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null}
            onClick={() => save(null)}
          >
            Remove
          </Button>
        ) : null}
        <AdminSubmitButton pending={busy === 'publishable-key'} disabled={busy !== null}>
          Save publishable key
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
