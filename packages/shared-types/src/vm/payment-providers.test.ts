import { describe, expect, it } from 'vitest';
import { isAppReturnUrl, payPagePath, readPayPageFragment } from './payment-providers';

const start = {
  kind: 'in_page' as const,
  sessionId: 'cs_test_123',
  clientSecret: 'cs_test_123_secret_abc',
  publishableKey: 'pk_test_0123456789abcdef',
  stripeAccount: 'acct_123',
};

const fragmentOf = (path: string) => path.slice(path.indexOf('#'));

describe('pay page fragment', () => {
  it('round-trips a session through the fragment, never the query string', () => {
    const path = payPagePath(start, { returnUrl: 'iconicedu://billing/paid' });
    expect(path.startsWith('/pay#')).toBe(true);
    expect(path).not.toContain('?');
    expect(readPayPageFragment(fragmentOf(path))).toEqual({
      checkout: start,
      returnUrl: 'iconicedu://billing/paid',
      purpose: 'payment',
    });
  });

  it('round-trips an own-key session with no Connect account or return link', () => {
    const own = { ...start, stripeAccount: null };
    const path = payPagePath(own, { purpose: 'card' });
    expect(path).not.toContain('account=');
    expect(readPayPageFragment(fragmentOf(path))).toEqual({
      checkout: own,
      returnUrl: null,
      purpose: 'card',
    });
  });

  it('refuses an incomplete or tampered fragment', () => {
    expect(readPayPageFragment('')).toBeNull();
    expect(readPayPageFragment('session=cs_1&secret=x&key=sk_test_abc')).toBeNull();
    expect(readPayPageFragment('session=pi_1&secret=x&key=pk_test_abc')).toBeNull();
    expect(
      readPayPageFragment('session=cs_1&secret=x&key=pk_test_abc&account=evil'),
    ).toBeNull();
  });

  it('hands back only to an app link, never a web address', () => {
    expect(isAppReturnUrl('iconicedu://billing')).toBe(true);
    expect(isAppReturnUrl('exp+iconicedu://billing')).toBe(true);
    for (const url of [
      'https://evil.example',
      'HTTP://evil.example',
      'javascript://alert(1)',
      'data://text/html',
      '//evil.example',
      'not a url',
      'vbscript://x',
      'otherapp://steal',
      'ICONICEDU-evil://x',
    ])
      expect(isAppReturnUrl(url)).toBe(false);
    const tampered = `${fragmentOf(payPagePath(start))}&return=${encodeURIComponent('https://evil.example')}`;
    expect(readPayPageFragment(tampered)?.returnUrl).toBeNull();
  });
});
