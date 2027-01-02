import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentProviderVM } from '@iconicedu/shared-types';

import { PaymentProvidersSettings } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-providers-settings';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';

const { checkoutResult } = vi.hoisted(() => ({
  checkoutResult: { value: { type: 'loading' } as Record<string, unknown> },
}));

vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  PaymentElement: () => <div data-testid="payment-element" />,
  useCheckoutElements: () => checkoutResult.value,
}));

const { getMock, postMock, putMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
  putMock: vi.fn(),
}));

vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

vi.mock('@iconicedu/web/lib/api/http-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@iconicedu/web/lib/api/http-client')>()),
  createApiClient: () => ({ get: getMock, post: postMock, put: putMock }),
}));

const capabilities = {
  onlineCheckout: true,
  savedPaymentMethods: true,
  automaticCharges: true,
  providerRefunds: true,
};

function provider(overrides: Partial<PaymentProviderVM>): PaymentProviderVM {
  return {
    provider: 'stripe',
    status: 'not_connected',
    available: true,
    capabilities,
    externalAccountId: null,
    connectionMethod: null,
    chargesEnabled: false,
    payoutsEnabled: false,
    requirementsDue: [],
    disabledReason: null,
    paymentInstructions: null,
    statusSyncedAt: null,
    ...overrides,
  };
}

const manual = provider({
  provider: 'manual',
  capabilities: {
    onlineCheckout: false,
    savedPaymentMethods: false,
    automaticCharges: false,
    providerRefunds: false,
  },
});

const loadStripe = vi.fn().mockResolvedValue({});

function renderSettings() {
  render(
    <PaymentProvidersSettings
      orgId="org-1"
      orgSlug="iconic-academy"
      loadStripe={loadStripe}
    />,
  );
}

describe('PaymentProvidersSettings', () => {
  beforeEach(() => {
    getMock.mockReset();
    postMock.mockReset();
    putMock.mockReset();
    window.sessionStorage.clear();
  });

  it('needs a reason before turning card payments off', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          externalAccountId: 'acct_1',
          connectionMethod: 'api_key',
          apiKeyHint: 'rk_live_…a1b2',
          livemode: true,
          chargesEnabled: true,
        }),
        manual,
      ],
    });
    putMock.mockResolvedValue({ status: 'disabled' });
    renderSettings();
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Turn off' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Turn off' }));
    expect(dialog.getByText('Say why you’re changing this.')).toBeTruthy();
    expect(putMock).not.toHaveBeenCalled();
    await user.type(dialog.getByLabelText('Reason'), 'Pausing');
    await user.click(dialog.getByRole('button', { name: 'Turn off' }));

    expect(putMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/enabled',
      {
        enabled: false,
        reason: 'Pausing',
      },
    );
  });

  it('turns on manual payments only with instructions and a reason', async () => {
    getMock.mockResolvedValueOnce({ providers: [provider({}), manual] });
    getMock.mockResolvedValue({
      providers: [
        provider({}),
        {
          ...manual,
          status: 'active',
          paymentInstructions: 'Account 000, reference: family name',
        },
      ],
    });
    putMock.mockResolvedValue({ status: 'active' });
    renderSettings();
    const user = userEvent.setup();

    // Stripe is connected only with the organization's own key (ADR-030).
    expect(await screen.findByText('Connect your Stripe account')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create a Stripe account' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Link an existing Stripe account' }),
    ).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Accept manual payments' }));
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.type(screen.getByLabelText('Reason for this change'), 'Bank transfers');
    await user.click(save);
    expect(
      screen.getByText('Tell families how to pay before turning this on.'),
    ).toBeTruthy();
    expect(putMock).not.toHaveBeenCalled();
    await user.type(
      screen.getByLabelText('What families see when paying'),
      'Account 000, reference: family name',
    );
    await user.click(save);

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith('/billing/org-1/payment-providers/manual', {
        enabled: true,
        paymentInstructions: 'Account 000, reference: family name',
        reason: 'Bank transfers',
      }),
    );
    expect(await screen.findByText(/^Saved\. Families can pay/)).toBeTruthy();
    expect(screen.getByText('No unsaved changes.')).toBeTruthy();
  });

  it('keeps unsaved bank transfer edits when Stripe is refreshed', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          connectionMethod: 'api_key',
          externalAccountId: 'acct_own',
          livemode: true,
        }),
        manual,
      ],
    });
    postMock.mockResolvedValue({ status: 'active' });
    renderSettings();
    const user = userEvent.setup();

    const instructions = await screen.findByLabelText('What families see when paying');
    await user.type(instructions, 'Account 000');
    await user.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByText('Stripe status updated')).toBeTruthy();
    expect(instructions).toHaveValue('Account 000');
  });

  it('says what is missing, and keeps the reason on screen when Stripe refuses the key', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:4000');
    getMock.mockResolvedValue({ providers: [provider({}), manual] });
    putMock.mockRejectedValue(new ApiHttpError(400, 'Stripe did not accept this key.'));
    renderSettings();
    const user = userEvent.setup();

    const connect = await screen.findByRole('button', { name: 'Connect with my key' });
    await user.click(connect);
    expect(screen.getByText('Paste your secret or restricted key.')).toBeTruthy();
    expect(screen.getByText(/It starts with whsec_/)).toBeTruthy();
    expect(screen.getByLabelText('Secret or restricted key')).toHaveFocus();
    expect(putMock).not.toHaveBeenCalled();

    await user.type(
      screen.getByLabelText('Secret or restricted key'),
      'rk_test_abcdefghijklmnop1234',
    );
    await user.type(screen.getByLabelText('Webhook signing secret'), 'whsec_local');
    await user.type(
      screen.getByLabelText('Reason for connecting with your key'),
      'Setup',
    );
    await user.click(connect);
    expect(await screen.findByText('Stripe did not accept this key.')).toBeTruthy();
    expect(screen.getByText(/Nothing was saved/)).toBeTruthy();
    vi.unstubAllEnvs();
  });

  it('connects Stripe with the organization’s own key and a signing secret, then clears the key', async () => {
    // A local API: the webhook cannot be registered, so a signing secret is required.
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:4000');
    getMock.mockResolvedValue({ providers: [provider({}), manual] });
    putMock.mockResolvedValue({ status: 'active' });
    renderSettings();
    const user = userEvent.setup();

    const keyInput = (await screen.findByLabelText(
      'Secret or restricted key',
    )) as HTMLInputElement;
    expect(keyInput.type).toBe('password');
    expect(
      screen.getByText('/iconic-academy/webhooks/stripe/accounts', { exact: false }),
    ).toBeTruthy();
    await user.type(keyInput, 'pk_live_notasecretkey12345');
    expect(screen.getByText(/Publishable keys \(pk_\) will not work/)).toBeTruthy();
    await user.clear(keyInput);
    await user.type(keyInput, 'rk_test_abcdefghijklmnop1234');
    await user.type(
      screen.getByLabelText(/Webhook signing secret/),
      'whsec_local_listen_secret',
    );
    const connect = screen.getByRole('button', {
      name: 'Connect with my key',
    }) as HTMLButtonElement;
    await user.click(connect);
    expect(screen.getByText('Say why you’re connecting this key.')).toBeTruthy();
    expect(putMock).not.toHaveBeenCalled();
    await user.type(
      screen.getByLabelText('Reason for connecting with your key'),
      'Self-serve setup',
    );
    await user.click(connect);

    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(
        '/billing/org-1/payment-providers/stripe/api-key',
        {
          apiKey: 'rk_test_abcdefghijklmnop1234',
          webhookSecret: 'whsec_local_listen_secret',
          reason: 'Self-serve setup',
        },
      ),
    );
    await waitFor(() => expect(keyInput.value).toBe(''));
    vi.unstubAllEnvs();
  });

  it('shows an own-key connection with its masked key and mode, and removes it with a reason', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          connectionMethod: 'api_key',
          externalAccountId: 'acct_own',
          chargesEnabled: true,
          payoutsEnabled: true,
          apiKeyHint: 'rk_live_…a1b2',
          livemode: true,
          webhookManaged: true,
        }),
        manual,
      ],
    });
    postMock.mockResolvedValue({ status: 'disconnected' });
    renderSettings();
    const user = userEvent.setup();

    expect(await screen.findByText('rk_live_…a1b2')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText(/We registered the webhook/)).toBeTruthy();
    expect(screen.queryByLabelText('Secret or restricted key')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove key' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Reason'), 'Rotating');
    await user.click(dialog.getByRole('button', { name: 'Remove key' }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith(
        '/billing/org-1/payment-providers/stripe/api-key/remove',
        { reason: 'Rotating' },
      ),
    );
  });

  it('saves a publishable key in the secret key’s mode, so families pay on our page (ADR-030)', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          connectionMethod: 'api_key',
          externalAccountId: 'acct_own',
          apiKeyHint: 'rk_live_…a1b2',
          livemode: true,
          publishableKeySet: false,
        }),
        manual,
      ],
    });
    putMock.mockResolvedValue({ publishableKeySet: true });
    renderSettings();
    const user = userEvent.setup();

    expect(await screen.findByText(/Families pay on Stripe's page/)).toBeTruthy();
    const keyInput = screen.getByLabelText('Publishable key');
    await user.type(keyInput, 'pk_test_0123456789abcdefgh');
    expect(screen.getByText(/so use pk_live_/)).toBeTruthy();
    await user.clear(keyInput);
    await user.type(keyInput, 'pk_live_0123456789abcdefgh');
    await user.type(screen.getByLabelText(/^Reason(?! for)/), 'Pay on our page');
    await user.click(screen.getByRole('button', { name: 'Save publishable key' }));
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(
        '/billing/org-1/payment-providers/stripe/publishable-key',
        { publishableKey: 'pk_live_0123456789abcdefgh', reason: 'Pay on our page' },
      ),
    );
  });

  it('sends the publishable key with a new own-key connection', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:4000');
    getMock.mockResolvedValue({ providers: [provider({}), manual] });
    putMock.mockResolvedValue({ status: 'active' });
    renderSettings();
    const user = userEvent.setup();

    await user.type(
      await screen.findByLabelText('Secret or restricted key'),
      'rk_test_abcdefghijklmnop1234',
    );
    await user.type(
      screen.getByLabelText(/Publishable key/),
      'pk_test_0123456789abcdefgh',
    );
    await user.type(
      screen.getByLabelText(/Webhook signing secret/),
      'whsec_local_listen_secret',
    );
    await user.type(
      screen.getByLabelText('Reason for connecting with your key'),
      'Setup',
    );
    await user.click(screen.getByRole('button', { name: 'Connect with my key' }));
    await waitFor(() =>
      expect(putMock).toHaveBeenCalledWith(
        '/billing/org-1/payment-providers/stripe/api-key',
        expect.objectContaining({ publishableKey: 'pk_test_0123456789abcdefgh' }),
      ),
    );
    vi.unstubAllEnvs();
  });

  it('tests the payment form with the organization’s keys, without a submit button (TASK-020)', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          connectionMethod: 'api_key',
          externalAccountId: 'acct_org',
          apiKeyHint: 'rk_test_…a1b2',
          livemode: false,
          publishableKeySet: true,
          chargesEnabled: true,
        }),
        manual,
      ],
    });
    postMock.mockResolvedValue({
      kind: 'in_page',
      sessionId: 'cs_test_form',
      clientSecret: 'cs_test_form_secret',
      publishableKey: 'pk_test_own',
      stripeAccount: null,
    });
    checkoutResult.value = { type: 'success', checkout: {} };
    renderSettings();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Test the payment form' }),
    );
    expect(postMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/test-form',
      {},
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'The payment form works.',
    );
    expect(loadStripe).toHaveBeenCalledWith('pk_test_own', undefined);
    expect(screen.getByTestId('payment-element')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close test' }));
    expect(screen.queryByTestId('payment-element')).toBeNull();
  });

  it('reports a key from another account, and offers the test only once an own key has its publishable key', async () => {
    const ownKey = provider({
      status: 'active',
      connectionMethod: 'api_key',
      externalAccountId: 'acct_own',
      apiKeyHint: 'rk_test_…a1b2',
      livemode: false,
      publishableKeySet: false,
    });
    getMock.mockResolvedValueOnce({ providers: [ownKey, manual] });
    const { unmount } = render(
      <PaymentProvidersSettings orgId="org-1" orgSlug="iconic-academy" />,
    );
    expect(await screen.findByText('rk_test_…a1b2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test the payment form' })).toBeNull();
    unmount();

    getMock.mockResolvedValue({
      providers: [{ ...ownKey, publishableKeySet: true }, manual],
    });
    postMock.mockResolvedValue({
      kind: 'in_page',
      sessionId: 'cs_test_form',
      clientSecret: 'cs_test_form_secret',
      publishableKey: 'pk_test_other',
      stripeAccount: null,
    });
    checkoutResult.value = {
      type: 'error',
      error: { message: 'No such checkout session.' },
    };
    renderSettings();
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Test the payment form' }));
    expect(await screen.findByText("The payment form didn't load.")).toBeTruthy();
    expect(screen.getByText('No such checkout session.')).toBeTruthy();
    expect(loadStripe).toHaveBeenCalledWith('pk_test_other', undefined);
  });

  it('explains when the organization does not have payments yet, or the user lacks billing permission', async () => {
    getMock.mockRejectedValueOnce(new ApiHttpError(404, 'Not found'));
    const { unmount } = render(
      <PaymentProvidersSettings orgId="org-1" orgSlug="iconic-academy" />,
    );
    expect(
      await screen.findByText(/not available for this organisation yet/),
    ).toBeTruthy();
    unmount();

    getMock.mockRejectedValueOnce(new ApiHttpError(403, 'Billing permission required'));
    render(<PaymentProvidersSettings orgId="org-1" orgSlug="iconic-academy" />);
    expect(await screen.findByText(/You need billing permission/)).toBeTruthy();
  });
});
