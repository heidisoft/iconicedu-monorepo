import { useLocalSearchParams } from 'expo-router';
import { useMobileFeatureFlag } from '@/hooks/use-mobile-feature-flag';
import { mobileFeatureFlagKeys } from '@/lib/feature-flags';

function firstParam(value: string | string[] | undefined): string | null {
  const resolved = Array.isArray(value) ? value[0] : value;
  return resolved && resolved.length > 0 ? resolved : null;
}

/**
 * Thread-reply focus for a conversation screen, gated by
 * `enableThreadReplyFocus`. A thread-reply notification opens the screen with
 * `focusThreadId` (and `focusMessageId` when known) so the thread opens and the
 * reply is highlighted.
 */
export function useThreadReplyFocus() {
  const enabled = useMobileFeatureFlag(mobileFeatureFlagKeys.enableThreadReplyFocus);
  const params = useLocalSearchParams<{
    focusThreadId?: string | string[];
    focusMessageId?: string | string[];
  }>();
  return {
    enableThreadReplyFocus: enabled,
    focusThreadId: enabled ? firstParam(params.focusThreadId) : null,
    focusReplyId: enabled ? firstParam(params.focusMessageId) : null,
  };
}
