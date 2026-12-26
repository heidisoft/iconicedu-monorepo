import type { AvatarSource, ThemeKey } from '@iconicedu/shared-types';

import { THEME_KEY_SET } from '@iconicedu/web/lib/profile/constants/theme';

export function deriveDisplayName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}): string {
  const fullName =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
      : null;
  if (fullName?.trim()) {
    return fullName.trim();
  }
  if (user.email) {
    return user.email.split('@')[0];
  }
  return 'New user';
}

export function resolveAvatarSource(value: string | null): AvatarSource {
  if (value === 'upload' || value === 'external' || value === 'seed') {
    return value;
  }
  return 'seed';
}

export function resolveThemeKey(value: string | null): ThemeKey | null {
  if (value && THEME_KEY_SET.has(value as ThemeKey)) {
    return value as ThemeKey;
  }
  return null;
}
