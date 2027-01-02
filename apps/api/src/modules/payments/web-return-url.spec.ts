import { webOrigin, webReturnUrl } from './web-return-url';

describe('web return urls', () => {
  const origin = new URL('https://academy.example.invalid');

  it('accepts paths on the web app', () => {
    expect(webReturnUrl(origin, '/admin/billing/payments?stripe=return')).toBe(
      'https://academy.example.invalid/admin/billing/payments?stripe=return',
    );
  });

  it.each([
    'https://evil.example/steal',
    '//evil.example/steal',
    '/\\evil.example',
    'admin/billing',
    '/admin billing',
    `/${'a'.repeat(300)}`,
  ])('refuses %s, which could leave the web app', (path) => {
    expect(webReturnUrl(origin, path)).toBeNull();
  });

  it('requires https and a real host in production', () => {
    expect(
      webOrigin({
        WEB_URL: 'https://academy.example.invalid/app',
        NODE_ENV: 'production',
      })?.toString(),
    ).toBe('https://academy.example.invalid/');
    expect(
      webOrigin({ WEB_URL: 'http://academy.example.invalid', NODE_ENV: 'production' }),
    ).toBeNull();
    expect(webOrigin({ NODE_ENV: 'production' })).toBeNull();
    expect(webOrigin({ WEB_URL: 'https://user:pw@academy.example.invalid' })).toBeNull();
    expect(webOrigin({})?.toString()).toBe('http://localhost:3000/');
  });
});
