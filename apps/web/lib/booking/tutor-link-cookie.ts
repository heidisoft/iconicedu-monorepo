import { isTutorLinkCode } from '@iconicedu/shared-types';

/**
 * A tutor's invitation link (`/t/<code>`, ADR-032) carries its code through sign-up in
 * this cookie, so the first Book a class opens narrowed to that tutor. The code is
 * shared openly by the tutor, so the page's own script may read it.
 */
export const TUTOR_LINK_COOKIE = 'iconic_tutor_link';
export const TUTOR_LINK_COOKIE_MAX_AGE = 60 * 60 * 24;

/** The tutor link code saved before sign-up, removed as it's read. */
export function takeTutorLinkCode(): string | null {
  if (typeof document === 'undefined') return null;
  const entry = document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${TUTOR_LINK_COOKIE}=`));
  if (!entry) return null;
  document.cookie = `${TUTOR_LINK_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  const code = decodeURIComponent(entry.slice(TUTOR_LINK_COOKIE.length + 1));
  return isTutorLinkCode(code) ? code : null;
}
