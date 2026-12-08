import type Stripe from 'stripe';
import { describePaymentProvider } from '../payment-provider';
import { ManualPaymentProvider } from '../manual-payment-provider';
import { toStripeConnectAccount } from './stripe-connect.gateway';
import { StripePaymentProvider, stripeAccountStatus } from './stripe-payment-provider';

const account = {
  id: 'acct_123',
  chargesEnabled: false,
  payoutsEnabled: false,
  detailsSubmitted: false,
  requirementsDue: [],
  disabledReason: null,
};

describe('stripe account status', () => {
  it('is pending until onboarding is submitted', () => {
    expect(stripeAccountStatus(account, null)).toBe('pending');
  });

  it('is active only when charges are enabled after onboarding', () => {
    expect(
      stripeAccountStatus(
        { ...account, chargesEnabled: true, detailsSubmitted: true },
        'pending',
      ),
    ).toBe('active');
  });

  it('is restricted when Stripe paused charges', () => {
    expect(stripeAccountStatus({ ...account, detailsSubmitted: true }, 'active')).toBe(
      'restricted',
    );
    expect(
      stripeAccountStatus(
        { ...account, disabledReason: 'requirements.past_due' },
        'active',
      ),
    ).toBe('restricted');
  });

  it('keeps an organization choice to turn Stripe off, and a revoked link', () => {
    const ready = { ...account, chargesEnabled: true, detailsSubmitted: true };
    expect(stripeAccountStatus(ready, 'disabled')).toBe('disabled');
    expect(stripeAccountStatus(ready, 'disconnected')).toBe('disconnected');
  });

  it('reads past-due and currently-due requirements once each', () => {
    const read = toStripeConnectAccount({
      id: 'acct_123',
      charges_enabled: true,
      payouts_enabled: false,
      details_submitted: true,
      requirements: {
        past_due: ['external_account'],
        currently_due: ['external_account', 'business_profile.url'],
        disabled_reason: null,
      },
    } as unknown as Stripe.Account);
    expect(read.requirementsDue).toEqual(['business_profile.url', 'external_account']);
    expect(read.chargesEnabled).toBe(true);
  });
});

describe('payment provider view', () => {
  it('shows an unfinished Stripe link as not connected', () => {
    const stripe = new StripePaymentProvider(null);
    const view = describePaymentProvider(stripe, {
      id: 'row',
      provider: 'stripe',
      status: 'pending',
      externalAccountId: null,
      connectionMethod: null,
      chargesEnabled: false,
      payoutsEnabled: false,
      requirementsDue: [],
      disabledReason: null,
      paymentInstructions: null,
      statusSyncedAt: null,
    });
    expect(view.status).toBe('not_connected');
    expect(view.available).toBe(false);
  });

  it('describes what each provider can do', () => {
    const manual = describePaymentProvider(new ManualPaymentProvider(), null);
    expect(manual).toMatchObject({ status: 'not_connected', available: true });
    expect(manual.capabilities).toEqual({
      onlineCheckout: false,
      savedPaymentMethods: false,
      automaticCharges: false,
      providerRefunds: false,
    });
    expect(
      describePaymentProvider(new StripePaymentProvider(null), null).capabilities,
    ).toMatchObject({ onlineCheckout: true, automaticCharges: true });
  });
});
