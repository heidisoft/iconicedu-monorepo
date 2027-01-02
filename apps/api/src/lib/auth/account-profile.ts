import { InternalServerErrorException } from '@nestjs/common';
import type { SupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';

/**
 * The profile an account acts as: its active profile, or its first one. Used to
 * fill `created_by` / `updated_by` the way the web did before ADR-038 moved
 * these writes here; it is a label for the audit columns, not an access check.
 */
export async function resolveAccountProfileId(
  supabase: SupabaseServiceClient,
  accountId: string,
): Promise<string | null> {
  const { data: account, error } = await supabase
    .from('accounts')
    .select('active_profile_id')
    .eq('id', accountId)
    .is('deleted_at', null)
    .maybeSingle<{ active_profile_id: string | null }>();
  if (error) throw new InternalServerErrorException(error.message);
  if (account?.active_profile_id) return account.active_profile_id;

  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('id')
    .eq('account_id', accountId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .returns<Array<{ id: string }>>();
  if (profileError) throw new InternalServerErrorException(profileError.message);
  return profiles?.[0]?.id ?? null;
}
