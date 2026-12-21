import type { CheckoutStateVM } from '@iconicedu/shared-types';
import { readPayPageFragment } from '@iconicedu/shared-types';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/lib/api/billing', () => ({ fetchCheckoutState: jest.fn() }));

import { openCheckout } from './open-checkout';

const inPage = {
  kind: 'in_page' as const,
  sessionId: 'cs_test_1',
  clientSecret: 'cs_test_1_secret_x',
  publishableKey: 'pk_test_platform',
  stripeAccount: 'acct_org',
};

const state = (value: CheckoutStateVM['state']): CheckoutStateVM => ({
  kind: 'payment',
  state: value,
  bookingOutcome: null,
});

const noSleep = () => Promise.resolve();

describe('openCheckout', () => {
  it('opens Stripe’s page when the API answered redirect, and waits for nothing', async () => {
    const open = jest.fn().mockResolvedValue(undefined);
    const readState = jest.fn();
    await expect(
      openCheckout(
        'org-1',
        { kind: 'redirect', url: 'https://checkout.stripe.test/a' },
        {
          open,
          readState,
        },
      ),
    ).resolves.toBeNull();
    expect(open).toHaveBeenCalledWith('https://checkout.stripe.test/a');
    expect(readState).not.toHaveBeenCalled();
  });

  it('opens our own pay page with the session in the fragment, then waits for it to settle', async () => {
    const open = jest.fn().mockResolvedValue(undefined);
    const readState = jest
      .fn()
      .mockResolvedValueOnce(state('pending'))
      .mockResolvedValue(state('settled'));
    await expect(
      openCheckout('org-1', inPage, { open, readState, sleep: noSleep, purpose: 'card' }),
    ).resolves.toEqual(state('settled'));
    const url = new URL(open.mock.calls[0][0]);
    expect(url.pathname).toBe('/pay');
    expect(url.search).toBe('');
    expect(readPayPageFragment(url.hash)).toEqual({
      checkout: inPage,
      returnUrl: null,
      purpose: 'card',
    });
    expect(readState).toHaveBeenCalledWith('org-1', 'cs_test_1');
  });

  it('reports a payment that did not go through', async () => {
    await expect(
      openCheckout('org-1', inPage, {
        open: jest.fn().mockResolvedValue(undefined),
        readState: jest.fn().mockResolvedValue(state('failed')),
        sleep: noSleep,
      }),
    ).resolves.toEqual(state('failed'));
  });

  it('stops waiting when nothing settles in time, as when the family closed without paying', async () => {
    const readState = jest.fn().mockResolvedValue(state('pending'));
    await expect(
      openCheckout('org-1', inPage, {
        open: jest.fn().mockResolvedValue(undefined),
        readState,
        sleep: noSleep,
        waitMs: 0,
      }),
    ).resolves.toBeNull();
    expect(readState).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting through a failed read', async () => {
    const readState = jest
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(state('settled'));
    await expect(
      openCheckout('org-1', inPage, {
        open: jest.fn().mockResolvedValue(undefined),
        readState,
        sleep: noSleep,
      }),
    ).resolves.toEqual(state('settled'));
  });
});
