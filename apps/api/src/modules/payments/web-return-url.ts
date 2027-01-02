/**
 * Web page Stripe sends staff back to after linking an existing account. It is
 * registered once with Stripe, so it cannot carry the organization's slug; the
 * page finishes the link for the organization that started it.
 */
export const STRIPE_OAUTH_CALLBACK_PATH = '/stripe-connect/callback';

/**
 * The web app's origin, from `WEB_URL`. Production requires https and a real
 * host, so a misconfigured server never hands Stripe a localhost return link.
 */
export function webOrigin(
  env: Record<string, string | undefined> = process.env,
): URL | null {
  try {
    const origin = new URL(env.WEB_URL?.trim() || 'http://localhost:3000');
    if (
      origin.username ||
      origin.password ||
      !['http:', 'https:'].includes(origin.protocol) ||
      (env.NODE_ENV === 'production' &&
        (origin.protocol !== 'https:' ||
          ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)))
    )
      return null;
    return new URL(origin.origin);
  } catch {
    return null;
  }
}

/**
 * A same-origin URL for a path the client chose. Only an absolute path on the
 * web app is accepted, so a caller cannot turn Stripe's redirect into an open
 * redirect to another site.
 */
export function webReturnUrl(origin: URL, path: string): string | null {
  if (!/^\/(?![/\\])/.test(path) || /[\s\\]/.test(path) || path.length > 300) return null;
  const url = new URL(path, origin);
  return url.origin === origin.origin ? url.toString() : null;
}
