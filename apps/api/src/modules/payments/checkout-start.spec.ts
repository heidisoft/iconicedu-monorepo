import { checkoutUiFor, sessionUi, toCheckoutStart } from './checkout-start';
import {
  checkedPublishableKey,
  paymentMethodDomainOf,
} from './payment-providers.service';

const client = {
  publishableKey: 'pk_test_0123456789abcdefgh',
  stripeAccount: 'acct_org',
};

describe('checkoutUiFor', () => {
  it('uses our own page only when the client asked and the form can load', () => {
    expect(checkoutUiFor('in_page', client)).toBe('in_page');
    expect(checkoutUiFor('in_page', null)).toBe('hosted');
    expect(checkoutUiFor('hosted', client)).toBe('hosted');
    // An older client that sends nothing keeps Stripe's page.
    expect(checkoutUiFor(undefined, client)).toBe('hosted');
  });
});

describe('toCheckoutStart', () => {
  it('opens the form with its secret and key', () => {
    const handle = { id: 'cs_1', url: null, clientSecret: 'cs_1_secret' };
    expect(sessionUi(handle)).toBe('in_page');
    expect(toCheckoutStart(handle, client)).toEqual({
      kind: 'in_page',
      sessionId: 'cs_1',
      clientSecret: 'cs_1_secret',
      publishableKey: client.publishableKey,
      stripeAccount: 'acct_org',
    });
  });

  it('sends the family to Stripe’s page for a hosted session', () => {
    const handle = {
      id: 'cs_1',
      url: 'https://checkout.stripe.test/cs_1',
      clientSecret: null,
    };
    expect(sessionUi(handle)).toBe('hosted');
    expect(toCheckoutStart(handle, client)).toEqual({
      kind: 'redirect',
      url: 'https://checkout.stripe.test/cs_1',
    });
  });

  it('refuses a form session with no key to load it with', () => {
    expect(() =>
      toCheckoutStart({ id: 'cs_1', url: null, clientSecret: 'cs_1_secret' }, null),
    ).toThrow('cannot be opened');
  });
});

describe('checkedPublishableKey', () => {
  it('accepts a publishable key in the secret key’s mode and clears on empty', () => {
    expect(checkedPublishableKey(' pk_test_0123456789abcdefgh ', false)).toBe(
      'pk_test_0123456789abcdefgh',
    );
    expect(checkedPublishableKey('pk_live_0123456789abcdefgh', true)).toBe(
      'pk_live_0123456789abcdefgh',
    );
    expect(checkedPublishableKey('', false)).toBeNull();
    expect(checkedPublishableKey(null, true)).toBeNull();
  });

  it('refuses a secret key or a key from the other mode', () => {
    expect(() => checkedPublishableKey('sk_test_0123456789abcdefgh', false)).toThrow(
      'publishable key',
    );
    expect(() => checkedPublishableKey('pk_live_0123456789abcdefgh', false)).toThrow(
      'pk_test_',
    );
    expect(() => checkedPublishableKey('pk_test_0123456789abcdefgh', true)).toThrow(
      'pk_live_',
    );
  });
});

describe('paymentMethodDomainOf', () => {
  it('registers a public https host only', () => {
    expect(paymentMethodDomainOf(new URL('https://App.Example.com/path'))).toBe(
      'app.example.com',
    );
    expect(paymentMethodDomainOf(new URL('http://app.example.com'))).toBeNull();
    expect(paymentMethodDomainOf(new URL('https://localhost:3000'))).toBeNull();
    expect(paymentMethodDomainOf(new URL('https://127.0.0.1'))).toBeNull();
    expect(paymentMethodDomainOf(null)).toBeNull();
  });
});
