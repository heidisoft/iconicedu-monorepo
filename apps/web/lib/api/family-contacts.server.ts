import type { SupabaseClient } from '@supabase/supabase-js';
import { hasAddOn, type FamilyContactVM } from '@iconicedu/shared-types';

import { getOrgAccess } from '@iconicedu/web/lib/admin/org-access.server';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';

/**
 * A parent's contacts. None when they can't be loaded, or while the organization has
 * Dedicated staff & teams off (ADR-040 §8): the page works without them.
 */
export async function loadFamilyContacts(
  supabase: SupabaseClient,
  orgId: string,
  profile: { id: string; kind: string } | null | undefined,
): Promise<FamilyContactVM[]> {
  if (profile?.kind !== 'guardian') return [];
  if (!hasAddOn(await getOrgAccess(orgId), 'dedicated_staff')) return [];
  return staffAssignmentsApi
    .myContacts(createApiClient(supabase), orgId)
    .then(({ contacts }) => contacts)
    .catch(() => []);
}
