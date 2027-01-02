import { platformFeatureFlagKeys } from '@iconicedu/shared-types';
import {
  evaluatePosthogBooleanFlag,
  resolveFeatureFlagAppEnv,
  type FeatureFlagPersonProperties,
} from '@iconicedu/utils';

/**
 * ADR-034: the API asks PostHog for every flag, in every environment. Nothing
 * local turns a flag on: target an environment in PostHog with `app_env`
 * (local, development, preview or production), which every evaluation sends.
 */
export const apiFeatureFlagKeys = platformFeatureFlagKeys;

type ApiFeatureFlagKey = (typeof apiFeatureFlagKeys)[keyof typeof apiFeatureFlagKeys];

type EvaluateApiBooleanFlagInput = {
  flagKey: ApiFeatureFlagKey;
  distinctId: string;
  personProperties?: FeatureFlagPersonProperties;
  timeoutMs?: number;
};

const DEFAULT_POSTHOG_HOST = 'https://t.iconicedu.lk';

/** The environment this API runs in, as PostHog release conditions see it. */
export function apiFeatureFlagAppEnv() {
  return resolveFeatureFlagAppEnv(
    process.env.APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV,
    process.env.NODE_ENV,
  );
}

export async function evaluateApiBooleanFlag(
  input: EvaluateApiBooleanFlagInput,
): Promise<boolean> {
  return evaluatePosthogBooleanFlag({
    config: {
      apiKey: process.env.POSTHOG_KEY,
      host: process.env.POSTHOG_HOST?.trim() || DEFAULT_POSTHOG_HOST,
    },
    flagKey: input.flagKey,
    distinctId: input.distinctId,
    appEnv: apiFeatureFlagAppEnv(),
    personProperties: input.personProperties,
    timeoutMs: input.timeoutMs,
  });
}
