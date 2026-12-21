import { describe, expect, it } from 'vitest';
import { payPagePath, readPayPageFragment } from './payment-providers';

const start = {
  kind: 'in_page' as const,
  sessionId: 'cs_test_123',
  clientSecret: 'cs_test_123_secret_abc',
  publishableKey: 'pk_test_0123456789abcdef',
  stripeAccount: 'acct_123',
};

describe('pay page fragment', () => {
  it('round-trips a session through the fragment, never the query string', () => {
    const path = payPagePath('iconic', start);
    expect(path.startsWith('/iconic/pay#')).toBe(true);
    expect(path).not.toContain('?');
    expect(readPayPageFragment(path.slice(path.indexOf('#')))).toEqual(start);
  });

  it('round-trips an own-key session with no Connect account', () => {
    const own = { ...start, stripeAccount: null };
    const path = payPagePath('iconic', own);
    expect(path).not.toContain('account=');
    expect(readPayPageFragment(path.split('#')[1]!)).toEqual(own);
  });

  it('refuses an incomplete or tampered fragment', () => {
    expect(readPayPageFragment('')).toBeNull();
    expect(readPayPageFragment('session=cs_1&secret=x&key=sk_test_abc')).toBeNull();
    expect(readPayPageFragment('session=pi_1&secret=x&key=pk_test_abc')).toBeNull();
    expect(
      readPayPageFragment('session=cs_1&secret=x&key=pk_test_abc&account=evil'),
    ).toBeNull();
  });
});
