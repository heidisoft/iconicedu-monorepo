import * as React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutStartVM, CheckoutStateVM } from '@iconicedu/shared-types';
import { CheckoutDialog } from './checkout-dialog';
import { PendingCheckoutDialog, useCheckout, type CheckoutRequest } from './use-checkout';

// Stripe's form is an iframe; the test drives what the SDK reports instead.
const sdk = vi.hoisted(() => ({
  result: { type: 'loading' } as
    | { type: 'loading' }
    | { type: 'error'; error: { message: string } }
    | {
        type: 'success';
        checkout: {
          email: string | null;
          canConfirm: boolean;
          confirm: ReturnType<typeof vi.fn>;
        };
      },
}));

vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="stripe-provider">{children}</div>
  ),
  PaymentElement: () => <div data-testid="payment-element" />,
  useCheckoutElements: () => sdk.result,
}));

const inPage: Extract<CheckoutStartVM, { kind: 'in_page' }> = {
  kind: 'in_page',
  sessionId: 'cs_test_1',
  clientSecret: 'cs_test_1_secret_x',
  publishableKey: 'pk_test_platform',
  stripeAccount: 'acct_org',
};

const settled: CheckoutStateVM = {
  kind: 'payment',
  state: 'settled',
  bookingOutcome: null,
};

function ready(email: string | null = 'parent@example.invalid') {
  const confirm = vi.fn().mockResolvedValue({ type: 'success', session: {} });
  sdk.result = { type: 'success', checkout: { email, canConfirm: true, confirm } };
  return confirm;
}

function renderDialog(
  overrides: Partial<React.ComponentProps<typeof CheckoutDialog>> = {},
) {
  const props = {
    checkout: inPage,
    purpose: 'payment' as const,
    title: 'Pay',
    submitLabel: 'Pay now',
    readState: vi.fn().mockResolvedValue(settled),
    onSettled: vi.fn(),
    onClose: vi.fn(),
    onUseHostedPage: vi.fn(),
    pollMs: 5,
    loadStripe: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
  render(<CheckoutDialog {...props} />);
  return props;
}

beforeEach(() => {
  sdk.result = { type: 'loading' };
});

describe('CheckoutDialog', () => {
  it('loads Stripe on the academy’s Connect account', () => {
    ready();
    const props = renderDialog();
    expect(props.loadStripe).toHaveBeenCalledWith('pk_test_platform', {
      stripeAccount: 'acct_org',
    });
  });

  it('loads an own-key academy’s form without a Connect account', () => {
    ready();
    const props = renderDialog({ checkout: { ...inPage, stripeAccount: null } });
    expect(props.loadStripe).toHaveBeenCalledWith('pk_test_platform', undefined);
  });

  it('confirms, then waits for the API to settle the payment before reporting it', async () => {
    const confirm = ready();
    const readState = vi
      .fn()
      .mockResolvedValueOnce({ ...settled, state: 'pending' })
      .mockResolvedValue(settled);
    const props = renderDialog({ readState });
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(confirm).toHaveBeenCalledWith({ redirect: 'if_required' });
    expect(await screen.findByText('Confirming…')).toBeInTheDocument();
    await waitFor(() => expect(props.onSettled).toHaveBeenCalledWith(settled));
    expect(readState).toHaveBeenCalledWith('cs_test_1');
    expect(readState).toHaveBeenCalledTimes(2);
  });

  it('shows a declined card and stays on the form', async () => {
    const confirm = ready();
    confirm.mockResolvedValue({
      type: 'error',
      error: { message: 'Your card was declined.' },
    });
    const props = renderDialog();
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your card was declined.');
    expect(screen.getByTestId('payment-element')).toBeInTheDocument();
    expect(props.readState).not.toHaveBeenCalled();
  });

  it('asks for an email when the session has none, and sends it with the payment', async () => {
    const confirm = ready(null);
    renderDialog();
    const pay = await screen.findByRole('button', { name: 'Pay now' });
    expect(pay).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText('Email for your receipt'),
      'p@example.invalid',
    );
    await userEvent.click(pay);
    expect(confirm).toHaveBeenCalledWith({
      redirect: 'if_required',
      email: 'p@example.invalid',
    });
  });

  it('says so when the payment fails after confirming', async () => {
    ready();
    renderDialog({
      readState: vi.fn().mockResolvedValue({ ...settled, state: 'failed' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(await screen.findByText(/didn't go through/)).toBeInTheDocument();
  });

  it('tells the family it is still confirming after the wait, and keeps checking', async () => {
    ready();
    const readState = vi.fn().mockResolvedValue({ ...settled, state: 'pending' });
    renderDialog({ readState, settleTimeoutMs: 0 });
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(await screen.findByText(/being confirmed/)).toBeInTheDocument();
    const calls = readState.mock.calls.length;
    await waitFor(() => expect(readState.mock.calls.length).toBeGreaterThan(calls));
  });

  it('offers Stripe’s page when Stripe.js cannot load', async () => {
    const props = renderDialog({ loadStripe: vi.fn().mockResolvedValue(null) });
    await userEvent.click(
      await screen.findByRole('button', { name: "Pay on Stripe's page instead" }),
    );
    expect(props.onUseHostedPage).toHaveBeenCalled();
  });

  it('offers Stripe’s page when the form reports an error', async () => {
    sdk.result = { type: 'error', error: { message: 'Session expired' } };
    renderDialog();
    expect(await screen.findByText('Session expired')).toBeInTheDocument();
  });

  it('says a card setup charges nothing', async () => {
    ready();
    renderDialog({ purpose: 'card', submitLabel: 'Save card' });
    expect(await screen.findByText(/won't be charged today/)).toBeInTheDocument();
  });
});

describe('useCheckout', () => {
  function Host({
    start,
    request,
    navigate,
  }: {
    start: CheckoutStartVM;
    request: CheckoutRequest;
    navigate: (url: string) => void;
  }) {
    const checkout = useCheckout(navigate);
    return (
      <>
        <button onClick={() => checkout.open(start, request)}>Open</button>
        <PendingCheckoutDialog
          pending={checkout.pending}
          close={checkout.close}
          navigate={navigate}
          readState={vi.fn().mockResolvedValue(settled)}
          loadStripe={vi.fn().mockResolvedValue({})}
        />
      </>
    );
  }

  const request = (hosted: CheckoutStartVM): CheckoutRequest => ({
    purpose: 'payment',
    title: 'Pay',
    submitLabel: 'Pay now',
    hosted: vi.fn().mockResolvedValue(hosted),
    onSettled: vi.fn(),
  });

  it('sends the family to Stripe’s page when the API answered redirect', async () => {
    const navigate = vi.fn();
    render(
      <Host
        start={{ kind: 'redirect', url: 'https://checkout.stripe.test/a' }}
        request={request({ kind: 'redirect', url: 'unused' })}
        navigate={navigate}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/a');
  });

  it('switches to Stripe’s page on request, asking the API for a hosted session', async () => {
    ready();
    const navigate = vi.fn();
    const req = request({ kind: 'redirect', url: 'https://checkout.stripe.test/hosted' });
    render(<Host start={inPage} request={req} navigate={navigate} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await act(async () => {
      await userEvent.click(
        await screen.findByRole('button', { name: "Pay on Stripe's page instead" }),
      );
    });
    expect(req.hosted).toHaveBeenCalled();
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('https://checkout.stripe.test/hosted'),
    );
  });
});
