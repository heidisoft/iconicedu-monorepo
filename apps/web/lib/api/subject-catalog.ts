import type { SupabaseClient } from '@supabase/supabase-js';
import { STANDARD_SUBJECT_OPTIONS } from '@iconicedu/shared-types';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';

/**
 * The organization's active subject names, in catalog order. apps/api falls
 * back to the standard list when the organization has none yet.
 */
export function getSubjectOptions(supabase: SupabaseClient, orgId: string) {
  return createApiClient(supabase).get<string[]>('/subject-catalog/options', { orgId });
}

/**
 * For pages that only fill a subject picker: a failed read shows the standard
 * list instead of breaking the page.
 */
export function getSubjectOptionsOrDefaults(supabase: SupabaseClient, orgId: string) {
  return getSubjectOptions(supabase, orgId).catch(() => [...STANDARD_SUBJECT_OPTIONS]);
}
