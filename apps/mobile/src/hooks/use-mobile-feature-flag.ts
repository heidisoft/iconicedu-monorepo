import { useEffect, useState } from 'react';
import { parseBooleanFeatureFlag, type MobileFeatureFlagKey } from '@/lib/feature-flags';
import {
  useMobileFeatureFlagClient,
  type MobileFeatureFlagClient,
} from '@/providers/mobile-feature-flags-provider';

/**
 * The flag value PostHog persisted from its last refresh, read synchronously,
 * or undefined when the client has none yet or only answers asynchronously.
 */
function readCachedFlag(
  posthog: MobileFeatureFlagClient | null,
  key: MobileFeatureFlagKey,
): boolean | undefined {
  try {
    const value = posthog?.isFeatureEnabled?.(key);
    return typeof value === 'boolean' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function useMobileFeatureFlag(key: MobileFeatureFlagKey): boolean {
  const posthog = useMobileFeatureFlagClient();
  // Start from the cached value, not "off": a screen that reads a flag during
  // its first render (to shape its first request) must not wait for the
  // network refresh below to learn a flag that was already on last session.
  const [enabled, setEnabled] = useState(() => readCachedFlag(posthog, key) === true);

  useEffect(() => {
    let cancelled = false;
    let version = 0;
    const unsubscribe = posthog?.onFeatureFlags?.((flags) => {
      version += 1;
      if (!cancelled) setEnabled(parseBooleanFeatureFlag(flags?.[key]));
    });

    async function evaluate() {
      // No PostHog client (no key configured): every flag is off (ADR-034).
      if (!posthog) {
        setEnabled(false);
        return;
      }

      const evaluationVersion = version;
      try {
        if (posthog.reloadFeatureFlagsAsync) await posthog.reloadFeatureFlagsAsync();
        else await posthog.reloadFeatureFlags?.();
        const value = posthog.isFeatureEnabled
          ? await posthog.isFeatureEnabled(key)
          : await posthog.getFeatureFlag?.(key);

        if (!cancelled && evaluationVersion === version) {
          setEnabled(parseBooleanFeatureFlag(value));
        }
      } catch {
        if (!cancelled) {
          setEnabled(false);
        }
      }
    }

    void evaluate();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [key, posthog]);

  return enabled;
}
