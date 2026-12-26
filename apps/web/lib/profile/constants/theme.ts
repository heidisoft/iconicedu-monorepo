import { THEME_KEYS } from '@iconicedu/utils';
import { getAvatarBucket } from '@iconicedu/web/lib/storage/storage-paths';

// Shared with apps/api (ADR-038 phase 4b).
export { THEME_KEYS, THEME_KEY_SET } from '@iconicedu/utils';

export const AVATAR_BUCKET = getAvatarBucket();
export const AVATAR_SIGNED_URL_TTL = 60 * 60;

export const pickRandomThemeKey = () =>
  THEME_KEYS[Math.floor(Math.random() * THEME_KEYS.length)] ?? 'teal';
