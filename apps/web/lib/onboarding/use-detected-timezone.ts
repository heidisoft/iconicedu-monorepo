'use client';

import * as React from 'react';
import type { UserProfileVM } from '@iconicedu/shared-types';
import { getBrowserTimezone, normalizeTimezone } from '@iconicedu/utils';

/**
 * Saves the browser's time zone for a parent who has none, so sign-up doesn't ask.
 * When the browser can't tell (or the save fails) the time zone step is shown instead.
 */
export function useDetectedTimezone(
  profile: UserProfileVM,
  save: (profileId: string, timezone: string) => Promise<void>,
) {
  const attemptedFor = React.useRef<string | null>(null);
  const profileId = profile.ids?.id;
  const missing =
    profile.kind === 'guardian' && !normalizeTimezone(profile.prefs?.timezone);

  React.useEffect(() => {
    if (!missing || !profileId || attemptedFor.current === profileId) return;
    const timezone = normalizeTimezone(getBrowserTimezone());
    if (!timezone) return;
    attemptedFor.current = profileId;
    save(profileId, timezone).catch(() => {
      // The time zone step still asks for it.
    });
  }, [missing, profileId, save]);
}
