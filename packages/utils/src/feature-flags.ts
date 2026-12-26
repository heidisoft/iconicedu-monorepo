/**
 * ADR-034: one feature flag mechanism. PostHog decides every flag, on every
 * surface, in every environment. No environment variable, local override or
 * build setting turns a flag on; an environment is targeted in PostHog through
 * the `app_env` property each evaluation sends.
 *
 * This is the server-side evaluator the API and the web server share. Mobile
 * reads the same flags through the PostHog React Native SDK and sends the same
 * `app_env` property.
 */

export const FEATURE_FLAG_APP_ENVS = [
  'local',
  'development',
  'preview',
  'production',
] as const;
export type FeatureFlagAppEnv = (typeof FEATURE_FLAG_APP_ENVS)[number];

/** The person property PostHog release conditions use to target an environment. */
export const FEATURE_FLAG_APP_ENV_PROPERTY = 'app_env';

export type FeatureFlagPersonProperties = Record<
  string,
  string | number | boolean | null
>;

/**
 * The environment a process runs in, from its `*_APP_ENV` setting. Without one,
 * a production build counts as production and anything else as local, so a
 * misconfigured deployment never matches a local-only release condition.
 */
export function resolveFeatureFlagAppEnv(
  appEnv: string | null | undefined,
  nodeEnv?: string | null,
): FeatureFlagAppEnv {
  const value = appEnv?.trim().toLowerCase();
  if (value && (FEATURE_FLAG_APP_ENVS as readonly string[]).includes(value))
    return value as FeatureFlagAppEnv;
  return nodeEnv?.trim().toLowerCase() === 'production' ? 'production' : 'local';
}

/**
 * A flag's value as a boolean: `true`, a non-zero number, or a variant name
 * (any non-empty string other than "false", "0" or "off"). Anything else is off.
 */
export function parseFeatureFlagValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return (
    Boolean(normalized) &&
    normalized !== 'false' &&
    normalized !== '0' &&
    normalized !== 'off'
  );
}

export type PosthogFlagConfig = {
  apiKey: string | null | undefined;
  host: string | null | undefined;
};

export type EvaluatePosthogBooleanFlagInput = {
  config: PosthogFlagConfig;
  flagKey: string;
  distinctId: string | null | undefined;
  appEnv: FeatureFlagAppEnv;
  personProperties?: FeatureFlagPersonProperties;
  timeoutMs?: number;
  fetch?: typeof fetch;
};

export const DEFAULT_FEATURE_FLAG_TIMEOUT_MS = 2500;

function readFlags(payload: unknown): Record<string, unknown> | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const candidate = payload as {
    featureFlags?: Record<string, unknown>;
    feature_flags?: Record<string, unknown>;
  };
  const flags = candidate.featureFlags ?? candidate.feature_flags;
  return flags && typeof flags === 'object' ? flags : undefined;
}

/**
 * Asks PostHog's `/decide` endpoint whether a flag is on for one person.
 * Fails closed: no key, no host, no distinct id, a timeout, an error status or
 * an unknown flag all mean off.
 */
export async function evaluatePosthogBooleanFlag(
  input: EvaluatePosthogBooleanFlagInput,
): Promise<boolean> {
  const apiKey = input.config.apiKey?.trim();
  const host = input.config.host?.trim();
  const distinctId = input.distinctId?.trim();
  const flagKey = input.flagKey.trim();
  const doFetch = input.fetch ?? globalThis.fetch;
  if (!apiKey || !host || !distinctId || !flagKey || !doFetch) return false;

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    input.timeoutMs ?? DEFAULT_FEATURE_FLAG_TIMEOUT_MS,
  );
  try {
    const response = await doFetch(`${host.replace(/\/$/, '')}/decide/?v=3`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        distinct_id: distinctId,
        person_properties: {
          ...input.personProperties,
          [FEATURE_FLAG_APP_ENV_PROPERTY]: input.appEnv,
        },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return false;
    return parseFeatureFlagValue(readFlags(await response.json())?.[flagKey]);
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
