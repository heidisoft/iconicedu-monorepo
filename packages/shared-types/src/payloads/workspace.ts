import type { OrgProfileInput } from './org-profile';
import type { UUID } from '@iconicedu/shared-types/shared/shared';

/**
 * A workspace is an organization, so it is created with the organization details from
 * Settings → General. Unlike there, the contact email and timezone are required.
 */
export interface CreateWorkspaceInput extends OrgProfileInput {
  /** The first part of every page's path. */
  slug: string;
  contactEmail: string;
  /** Also the timezone billing starts with. */
  timezone: string;
  /** ISO 4217 code that prices, invoices and tutor pay start in. */
  currency: string;
}

export interface CreateWorkspaceResult {
  success: true;
  org: { id: UUID; name: string; slug: string };
  onboarding: { destination: string | null };
}

export const WORKSPACE_NAME_MAX_LENGTH = 120;
export const WORKSPACE_SLUG_MAX_LENGTH = 48;

/** Paths the web app already uses, so a workspace there could never be opened. */
export const RESERVED_WORKSPACE_SLUGS: readonly string[] = [
  'a',
  'about',
  'admin',
  'api',
  'auth',
  'code',
  'community',
  'contact',
  'cookies',
  'dashboard',
  'for-parents',
  'get-started',
  'how-it-works',
  'live',
  'locations',
  'login',
  'pay',
  'pricing',
  'privacy',
  'programs',
  'r',
  'regions',
  'stripe-connect',
  'subjects',
  't',
  'terms',
  'visual-test',
];

/** A workspace address from typed text: lowercase letters, numbers and single hyphens. */
export function normalizeWorkspaceSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .slice(0, WORKSPACE_SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
}

/** Why an address cannot be used, or null. Whether it is taken is only known to the API. */
export function workspaceSlugError(slug: string): string | null {
  if (!slug || slug !== normalizeWorkspaceSlug(slug)) {
    return 'Use lowercase letters, numbers and hyphens for the address.';
  }
  return RESERVED_WORKSPACE_SLUGS.includes(slug)
    ? 'That address is reserved. Choose another one.'
    : null;
}
