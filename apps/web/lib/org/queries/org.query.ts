import type { OrgRow } from '@iconicedu/shared-types';

import { createPublicApiClient } from '@iconicedu/web/lib/api/http-client';

type OrgLookup = { data: OrgRow | null; error: { message: string } | null };

/**
 * A workspace's id, name and address from apps/api's public directory
 * (`/org-directory`, ADR-038 phase 4d). The sign-in pages need them before anyone
 * signs in, so no session is used; `_supabase` is kept for the callers' sake.
 */
async function lookup(path: string): Promise<OrgLookup> {
  try {
    const org = await createPublicApiClient().get<OrgRow | null>(path);
    return { data: org ?? null, error: null };
  } catch (error) {
    return {
      data: null,
      error: {
        message: error instanceof Error ? error.message : 'Unable to load workspace',
      },
    };
  }
}

export async function getOrgById(_supabase: unknown, orgId: string) {
  return lookup(`/org-directory/id/${encodeURIComponent(orgId)}`);
}

export async function getOrgBySlug(_supabase: unknown, slug: string) {
  return lookup(`/org-directory/slug/${encodeURIComponent(slug)}`);
}

export async function getDefaultOrg(_supabase: unknown) {
  return lookup('/org-directory/default');
}
