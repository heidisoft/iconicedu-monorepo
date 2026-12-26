import { InternalServerErrorException } from '@nestjs/common';

/** Any Supabase client: the reader's session (RLS decides) or the service role. */
type Client = {
  from(table: string): {
    select(columns: string): {
      in(
        column: string,
        values: readonly string[],
      ): PromiseLike<{
        data: Array<{
          profile_id: string;
          city: string | null;
          postal_code: string | null;
        }> | null;
        error: { message: string } | null;
      }>;
    };
  };
};

export type ProfilePrivateDetails = { city: string | null; postal_code: string | null };

/**
 * A person's city and postal code by profile id (migration 20261230060000). With the reader's
 * session only the reader's own and their children's come back (can_edit_family_profile);
 * with the service role, everyone's. Missing ids have none to show.
 */
export async function readPrivateDetails(
  client: unknown,
  profileIds: readonly string[],
): Promise<Map<string, ProfilePrivateDetails>> {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await (client as Client)
    .from('profile_private_details')
    .select('profile_id, city, postal_code')
    .in('profile_id', ids);
  if (error) throw new InternalServerErrorException('Unable to load profile details');
  return new Map(
    (data ?? []).map((row) => [
      row.profile_id,
      { city: row.city, postal_code: row.postal_code },
    ]),
  );
}

/** The rows with `city` and `postal_code` filled where the client may read them, else null. */
export async function withPrivateDetails<T extends { id: string }>(
  client: unknown,
  rows: T[],
): Promise<Array<T & ProfilePrivateDetails>> {
  const details = await readPrivateDetails(
    client,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    ...row,
    city: details.get(row.id)?.city ?? null,
    postal_code: details.get(row.id)?.postal_code ?? null,
  }));
}

/** Writes them with the service role; null clears a value. */
export async function savePrivateDetails(
  serviceClient: unknown,
  row: {
    profileId: string;
    orgId: string;
    city: string | null;
    postalCode: string | null;
  },
): Promise<void> {
  const { error } = await (
    serviceClient as {
      from(table: string): {
        upsert(
          values: Record<string, unknown>,
          options: { onConflict: string },
        ): PromiseLike<{ error: { message: string } | null }>;
      };
    }
  )
    .from('profile_private_details')
    .upsert(
      {
        profile_id: row.profileId,
        org_id: row.orgId,
        city: row.city,
        postal_code: row.postalCode,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'profile_id' },
    );
  if (error) throw new InternalServerErrorException('Unable to save profile details');
}
