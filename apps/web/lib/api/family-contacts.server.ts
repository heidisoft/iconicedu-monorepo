import type { SupabaseClient } from '@supabase/supabase-js';
import type { FamilyContactVM } from '@iconicedu/shared-types';

import { enableDedicatedStaff } from '@iconicedu/web/flags';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { staffAssignmentsApi } from '@iconicedu/web/lib/api/staff-assignments';

/** A parent's contacts. None when they can't be loaded: the page works without them. */
export async function loadFamilyContacts(
  supabase: SupabaseClient,
  orgId: string,
  profile: { id: string; kind: string } | null | undefined,
): Promise<FamilyContactVM[]> {
  if (profile?.kind !== 'guardian') return [];
  const enabled = await enableDedicatedStaff.run({ identify: { profileId: profile.id } });
  if (!enabled) return [];
  return staffAssignmentsApi
    .myContacts(createApiClient(supabase), orgId)
    .then(({ contacts }) => contacts)
    .catch(() => []);
}
