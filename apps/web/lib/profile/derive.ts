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

// Shared with apps/api (ADR-038 phase 4b).
export { resolveAvatarSource, resolveThemeKey } from '@iconicedu/utils';
