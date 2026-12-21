import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentProviderVM } from '@iconicedu/shared-types';

import { PaymentProvidersSettings } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-providers-settings';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';
import { STRIPE_LINK_STORAGE_KEY } from '@iconicedu/web/lib/billing/payment-providers.api';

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

const { getMock, postMock, putMock, replaceMock, searchParams } = vi.hoisted(() => ({
  getMock: vi.fn(),
  postMock: vi.fn(),
  putMock: vi.fn(),
  replaceMock: vi.fn(),
  searchParams: { value: new URLSearchParams() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParams.value,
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
    connectAvailable: true,
    capabilities,
    canLinkExistingAccount: true,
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
  canLinkExistingAccount: false,
  capabilities: {
    onlineCheckout: false,
    savedPaymentMethods: false,
    automaticCharges: false,
    providerRefunds: false,
  },
});

const loadStripe = vi.fn().mockResolvedValue({});

function renderSettings(navigate = vi.fn()) {
  render(
    <PaymentProvidersSettings
      orgId="org-1"
      orgSlug="iconic-academy"
      navigate={navigate}
      loadStripe={loadStripe}
    />,
  );
  return navigate;
}

describe('PaymentProvidersSettings', () => {
  beforeEach(() => {
    getMock.mockReset();
    postMock.mockReset();
    putMock.mockReset();
    replaceMock.mockReset();
    searchParams.value = new URLSearchParams();
    window.sessionStorage.clear();
  });

  it('starts Stripe onboarding with return paths on this organization', async () => {
    getMock.mockResolvedValue({ providers: [provider({}), manual] });
    postMock.mockResolvedValue({
      url: 'https://connect.stripe.test/setup',
      method: 'created',
    });
    const navigate = renderSettings();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Create a Stripe account' }),
    );

    expect(postMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/onboarding',
      {
        returnPath: '/iconic-academy/admin/settings/payments?stripe=return',
        refreshPath: '/iconic-academy/admin/settings/payments?stripe=refresh',
      },
    );
    expect(navigate).toHaveBeenCalledWith('https://connect.stripe.test/setup');
  });

  it('remembers the organization before linking an existing account', async () => {
    getMock.mockResolvedValue({ providers: [provider({}), manual] });
    postMock.mockResolvedValue({
      url: 'https://connect.stripe.test/oauth',
      method: 'oauth',
    });
    const navigate = renderSettings();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole('button', { name: 'Link an existing Stripe account' }),
    );

    expect(
      JSON.parse(window.sessionStorage.getItem(STRIPE_LINK_STORAGE_KEY)!),
    ).toMatchObject({ orgId: 'org-1', orgSlug: 'iconic-academy' });
    expect(navigate).toHaveBeenCalledWith('https://connect.stripe.test/oauth');
  });

  it('offers only new accounts when linking is not configured', async () => {
    getMock.mockResolvedValue({
      providers: [provider({ canLinkExistingAccount: false }), manual],
    });
    renderSettings();
    expect(
      await screen.findByRole('button', { name: 'Create a Stripe account' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Link an existing Stripe account' }),
    ).toBeNull();
  });

  it('refreshes Stripe status when coming back from onboarding', async () => {
    searchParams.value = new URLSearchParams('stripe=return');
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'pending',
          externalAccountId: 'acct_1',
          connectionMethod: 'created',
          requirementsDue: ['external_account'],
        }),
        manual,
      ],
    });
    postMock.mockResolvedValue({ status: 'pending' });
    renderSettings();

    expect(
      await screen.findByRole('button', { name: 'Continue Stripe setup' }),
    ).toBeTruthy();
    expect(postMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/refresh',
      {},
    );
    expect(replaceMock).toHaveBeenCalledWith('/iconic-academy/admin/settings/payments');
    expect(screen.getByText(/Stripe needs 1 more detail/)).toBeTruthy();
  });

  it('needs a reason before turning card payments off', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          externalAccountId: 'acct_1',
          connectionMethod: 'oauth',
          chargesEnabled: true,
        }),
        manual,
      ],
    });
    putMock.mockResolvedValue({ status: 'disabled' });
    renderSettings();
    const user = userEvent.setup();

    const turnOff = await screen.findByRole('button', { name: 'Turn off' });
    expect((turnOff as HTMLButtonElement).disabled).toBe(true);
    await user.type(
      screen.getByLabelText('Reason for turning card payments off'),
      'Pausing',
    );
    await user.click(turnOff);

    expect(putMock).toHaveBeenCalledWith(
      '/billing/org-1/payment-providers/stripe/enabled',
      {
        enabled: false,
        reason: 'Pausing',
      },
    );
  });

  it('turns on manual payments only with instructions and a reason', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({ connectAvailable: false, canLinkExistingAccount: false }),
        manual,
      ],
    });
    putMock.mockResolvedValue({ status: 'active' });
    renderSettings();
    const user = userEvent.setup();

    // Without platform Connect keys, only the own-key path is offered.
    expect(await screen.findByText(/with your own API key/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create a Stripe account' })).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Accept manual payments' }));
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.type(screen.getByLabelText('Reason for this change'), 'Bank transfers');
    expect(save.disabled).toBe(true);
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
    expect(connect.disabled).toBe(true);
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
    await user.type(screen.getByLabelText('Reason for removing the key'), 'Rotating');
    await user.click(screen.getByRole('button', { name: 'Remove key' }));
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

  it('tests the payment form on the Connect account, without a submit button (TASK-020)', async () => {
    getMock.mockResolvedValue({
      providers: [
        provider({
          status: 'active',
          connectionMethod: 'created',
          externalAccountId: 'acct_org',
          chargesEnabled: true,
        }),
        manual,
      ],
    });
    postMock.mockResolvedValue({
      kind: 'in_page',
      sessionId: 'cs_test_form',
      clientSecret: 'cs_test_form_secret',
      publishableKey: 'pk_test_platform',
      stripeAccount: 'acct_org',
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
    expect(loadStripe).toHaveBeenCalledWith('pk_test_platform', {
      stripeAccount: 'acct_org',
    });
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
