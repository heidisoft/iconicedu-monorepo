import { resolveFeatureFlagAppEnv } from '@iconicedu/utils';

const DEFAULT_POSTHOG_HOST = 'https://t.iconicedu.lk';

/**
 * ADR-034: the one PostHog project the web server reads flags from, the same
 * one it sends analytics to. There is no separate project for local flags.
 */
export function posthogFlagConfig() {
  return {
    apiKey:
      process.env.POSTHOG_KEY?.trim() || process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim(),
    host:
      process.env.POSTHOG_HOST?.trim() ||
      process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() ||
      DEFAULT_POSTHOG_HOST,
  };
}

/** The environment this web server runs in, as PostHog release conditions see it. */
export function webFeatureFlagAppEnv() {
  return resolveFeatureFlagAppEnv(process.env.NEXT_PUBLIC_APP_ENV, process.env.NODE_ENV);
}
