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
  adminFieldRowClass,
} from '@iconicedu/web/components/admin/admin-form';
import {
  canRegisterWebhook,
  stripeAccountWebhookUrl,
} from '@iconicedu/web/lib/billing/payment-providers.api';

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
  onConnect,
  onRemove,
  onSetPublishableKey,
}: {
  orgSlug: string;
  stripe: PaymentProviderVM;
  busy: string | null;
  onConnect: (input: ConnectStripeApiKeyPayload) => Promise<boolean>;
  onRemove: (reason: string) => Promise<boolean>;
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
  const ready =
    keyLooksRight &&
    !publishableError &&
    reason.trim().length > 0 &&
    (!needsSecret || webhookSecret.trim().startsWith('whsec_'));

  const submit = async () => {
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
    if (ok) {
      setReason('');
      setPublishableKey('');
      setEditing(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-card/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">Your own Stripe API key</p>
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
          <PublishableKeyForm stripe={stripe} busy={busy} onSave={onSetPublishableKey} />
          <form
            className={adminFieldRowClass}
            onSubmit={(event) => {
              event.preventDefault();
              void onRemove(reason.trim()).then((ok) => ok && setReason(''));
            }}
          >
            <AdminField
              id="stripe-remove-reason"
              label="Reason for removing the key"
              description="Kept in the billing audit log."
              required
              className="flex-1"
            >
              <Input
                id="stripe-remove-reason"
                value={reason}
                maxLength={500}
                required
                onChange={(event) => setReason(event.target.value)}
                disabled={busy !== null}
              />
            </AdminField>
            <AdminSubmitButton
              variant="destructive"
              pending={busy === 'remove-key'}
              disabled={busy !== null || !reason.trim()}
            >
              Remove key
            </AdminSubmitButton>
          </form>
        </>
      ) : (
        <form
          className="flex flex-col gap-3"
          aria-label="Connect with your own Stripe key"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p className="text-muted-foreground">
            In your Stripe Dashboard, open Developers → API keys and create a restricted
            key (or use your secret key). It needs write access to Checkout Sessions,
            Payment Intents, Setup Intents, Payment Methods, Customers, Refunds and
            Webhook Endpoints, and read access to your account, balance and payouts.
          </p>
          <AdminField
            id="stripe-api-key"
            label="Secret or restricted key"
            required
            error={
              apiKey && !keyLooksRight
                ? 'Use a key starting with sk_ or rk_. Publishable keys (pk_) will not work.'
                : undefined
            }
          >
            <Input
              id="stripe-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="rk_live_… or sk_live_…"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              aria-invalid={apiKey && !keyLooksRight ? true : undefined}
              disabled={busy !== null}
            />
          </AdminField>
          <div className="flex flex-col gap-1 rounded-md bg-muted/50 p-3 text-xs">
            <p className="font-medium">Webhook</p>
            {autoWebhook ? (
              <p className="text-muted-foreground">
                We will register this webhook on your Stripe account:
              </p>
            ) : (
              <p className="text-muted-foreground">
                Add this endpoint in Stripe (Developers → Webhooks), or forward to it with{' '}
                <code>stripe listen</code>, then paste its signing secret below.
              </p>
            )}
            {webhookUrl ? (
              <code className="break-all font-mono">{webhookUrl}</code>
            ) : null}
            {webhookUrl ? (
              <p className="text-muted-foreground">
                It uses your organisation&apos;s web address. If that changes, save your
                key again so the webhook follows.
              </p>
            ) : (
              <p className="text-destructive">The API address is not configured.</p>
            )}
            <details>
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
            id="stripe-publishable-key"
            label="Publishable key"
            description="Optional. From the same page (pk_…). With it, families pay on IconicEdu's own page instead of Stripe's."
            error={publishableError ?? undefined}
          >
            <Input
              id="stripe-publishable-key"
              autoComplete="off"
              spellCheck={false}
              placeholder="pk_live_…"
              value={publishableKey}
              onChange={(event) => setPublishableKey(event.target.value)}
              aria-invalid={publishableError ? true : undefined}
              disabled={busy !== null}
            />
          </AdminField>
          <AdminField
            id="stripe-webhook-secret"
            label="Webhook signing secret"
            required={!autoWebhook}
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
          <AdminField
            id="stripe-connect-reason"
            label="Reason for connecting with your key"
            description="Kept in the billing audit log."
            required
          >
            <Input
              id="stripe-connect-reason"
              value={reason}
              maxLength={500}
              required
              onChange={(event) => setReason(event.target.value)}
              disabled={busy !== null}
            />
          </AdminField>
          <AdminFormActions>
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
              disabled={busy !== null || !ready}
            >
              {connected ? 'Save new key' : 'Connect with my key'}
            </AdminSubmitButton>
          </AdminFormActions>
        </form>
      )}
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
  onSave,
}: {
  stripe: PaymentProviderVM;
  busy: string | null;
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
  const error = publishableKeyError(key, mode ? `sk_${mode}_` : null);
  const save = (publishableKey: string | null) =>
    void onSave({ publishableKey, reason: reason.trim() }).then((ok) => {
      if (ok) {
        setKey('');
        setReason('');
      }
    });

  return (
    <form
      className="flex flex-col gap-3 rounded-md bg-muted/50 p-3"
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
          aria-invalid={error ? true : undefined}
          disabled={busy !== null}
        />
      </AdminField>
      <AdminField
        id="stripe-publishable-key-reason"
        label="Reason"
        description="Kept in the billing audit log."
        required
      >
        <Input
          id="stripe-publishable-key-reason"
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
          disabled={busy !== null}
        />
      </AdminField>
      <AdminFormActions>
        {stripe.publishableKeySet ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null || !reason.trim()}
            onClick={() => save(null)}
          >
            Remove
          </Button>
        ) : null}
        <AdminSubmitButton
          pending={busy === 'publishable-key'}
          disabled={busy !== null || !key.trim() || Boolean(error) || !reason.trim()}
        >
          Save publishable key
        </AdminSubmitButton>
      </AdminFormActions>
    </form>
  );
}
