import { redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveDefaultOrgLoginPath } from '@iconicedu/web/lib/org/resolve-auth-path';

export async function requireAuthedUser(supabase: SupabaseClient) {
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    // The default workspace comes from apps/api's public directory (ADR-038 4d).
    redirect(await resolveDefaultOrgLoginPath(supabase));
  }
  return data.user;
}
