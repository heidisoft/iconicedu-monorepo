import * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { payPagePath } from '@iconicedu/shared-types';
import { PayPage } from './pay-page';

const confirm = vi.hoisted(() => vi.fn());

vi.mock('@stripe/react-stripe-js/checkout', () => ({
  CheckoutElementsProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  PaymentElement: () => <div data-testid="payment-element" />,
  useCheckoutElements: () => ({
    type: 'success',
    checkout: { email: 'parent@example.invalid', canConfirm: true, confirm },
  }),
}));

const start = {
  kind: 'in_page' as const,
  sessionId: 'cs_test_1',
  clientSecret: 'cs_test_1_secret_x',
  publishableKey: 'pk_test_platform',
  stripeAccount: 'acct_org',
};

function openAt(path: string) {
  window.history.replaceState(null, '', path);
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  confirm.mockReset();
});

describe('PayPage', () => {
  it('pays from the fragment, then hands back to the app', async () => {
    confirm.mockResolvedValue({ type: 'success', session: {} });
    openAt(payPagePath(start, { returnUrl: 'iconicedu://billing' }));
    const openApp = vi.fn();
    const loadStripe = vi.fn().mockResolvedValue({});
    render(<PayPage loadStripe={loadStripe} openApp={openApp} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pay now' }));
    expect(loadStripe).toHaveBeenCalledWith('pk_test_platform', {
      stripeAccount: 'acct_org',
    });
    expect(confirm).toHaveBeenCalledWith({ redirect: 'if_required' });
    expect(openApp).toHaveBeenCalledWith('iconicedu://billing');
    expect(screen.getByText('Payment sent')).toBeInTheDocument();
  });

  it('says a card setup charges nothing', async () => {
    openAt(payPagePath(start, { purpose: 'card' }));
    render(<PayPage loadStripe={vi.fn().mockResolvedValue({})} />);
    expect(await screen.findByText(/won't be charged today/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save card' })).toBeInTheDocument();
  });

  it('refuses an incomplete link', async () => {
    openAt('/pay#session=cs_1');
    render(<PayPage />);
    expect(await screen.findByText(/isn't complete/)).toBeInTheDocument();
  });

  it('tells the family to go back when Stripe.js cannot load', async () => {
    openAt(payPagePath(start));
    render(<PayPage loadStripe={vi.fn().mockResolvedValue(null)} />);
    expect(
      await screen.findByText(/Go back to the app and try again/),
    ).toBeInTheDocument();
  });
});
