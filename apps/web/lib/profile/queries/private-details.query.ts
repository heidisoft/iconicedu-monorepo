import type { SupabaseClient } from '@supabase/supabase-js';

import type { ProfileRow } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

export type ProfilePrivateDetails = {
  city: string | null;
  postalCode: string | null;
};

/**
 * City and postal code live in `profile_private_details`, which only the person and
 * their guardians can read. apps/api adds them to the profiles it returns when the
 * caller may see them, so the web asks it rather than reading the table.
 */
export async function getProfilePrivateDetails(
  supabase: SupabaseClient,
  profileIds: string[],
): Promise<Map<string, ProfilePrivateDetails>> {
  const ids = Array.from(new Set(profileIds.filter(Boolean)));
  if (!ids.length) {
    return new Map();
  }
  const api = createApiClient(supabase);
  const rows = await api.get<Array<Pick<ProfileRow, 'id' | 'city' | 'postal_code'>>>(
    '/profiles',
    { ids: ids.join(',') },
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { city: row.city ?? null, postalCode: row.postal_code ?? null },
    ]),
  );
}

/** Puts the private details onto rows read without them. */
export function withProfilePrivateDetails<T extends ProfileRow>(
  rows: T[],
  details: Map<string, ProfilePrivateDetails>,
): T[] {
  return rows.map((row) => {
    const found = details.get(row.id);
    return {
      ...row,
      city: found?.city ?? null,
      postal_code: found?.postalCode ?? null,
    };
  });
}
