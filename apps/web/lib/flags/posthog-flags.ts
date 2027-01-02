import 'server-only';
import {
  evaluatePosthogBooleanFlag as evaluateWithPosthog,
  type FeatureFlagPersonProperties,
} from '@iconicedu/utils';
import { posthogFlagConfig, webFeatureFlagAppEnv } from './posthog-config';

/**
 * ADR-034: the web server asks PostHog for every flag, in every environment,
 * through the evaluator it shares with the API. No environment variable turns a
 * flag on; target an environment in PostHog with `app_env`, which every
 * evaluation sends.
 */
type EvaluatePosthogBooleanFlagInput = {
  flagKey: string;
  distinctId: string;
  personProperties?: FeatureFlagPersonProperties;
  timeoutMs?: number;
};

export async function evaluatePosthogBooleanFlag(
  input: EvaluatePosthogBooleanFlagInput,
): Promise<boolean> {
  return evaluateWithPosthog({
    config: posthogFlagConfig(),
    flagKey: input.flagKey,
    distinctId: input.distinctId,
    appEnv: webFeatureFlagAppEnv(),
    personProperties: input.personProperties,
    timeoutMs: input.timeoutMs,
  });
}
