import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import { parseFeatureFlagValue, resolveFeatureFlagAppEnv } from '@iconicedu/utils';

/**
 * ADR-034: mobile reads every flag from PostHog, the same project and keys as
 * web and the API. No `EXPO_PUBLIC_*` setting turns a flag on; target an
 * environment in PostHog with `app_env`, which the app sends with flag requests.
 */
export const mobileFeatureFlagKeys = platformFeatureFlagKeys;

export type MobileFeatureFlagKey =
  (typeof mobileFeatureFlagKeys)[keyof typeof mobileFeatureFlagKeys];

/** A flag's value as a boolean, the same rule web and the API use. */
export const parseBooleanFeatureFlag = parseFeatureFlagValue;

/** The environment this build runs in, as PostHog release conditions see it. */
export function mobileFeatureFlagAppEnv(
  appEnv: string | null | undefined = process.env.EXPO_PUBLIC_APP_ENV,
  // eslint-disable-next-line no-undef
  isDev: boolean = __DEV__,
) {
  return resolveFeatureFlagAppEnv(appEnv, isDev ? 'development' : 'production');
}
