import type {
  AdminFamilyInviteSummaryVM,
  AdminFamilyParticipantVM,
  AdminFamilyRowVM,
  AdminFamilyStatus,
} from '@iconicedu/shared-types';

import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';

export type AdminFamilyParticipant = AdminFamilyParticipantVM;
export type AdminFamilyInviteSummary = AdminFamilyInviteSummaryVM;
export type AdminFamilyRow = AdminFamilyRowVM;

/**
 * The admin Families list from apps/api (ADR-038 phase 4f). It reads with the person's
 * session, so a team member sees only the families their teams look after (ADR-037).
 */
export async function getAdminFamilyRows(
  orgId: string,
  status: AdminFamilyStatus = 'active',
): Promise<AdminFamilyRow[]> {
  if (!orgId) {
    return [];
  }
  const supabase = await createSupabaseServerClient();
  return (
    (await createApiClient(supabase).get<AdminFamilyRow[]>(
      `/admin/users/${encodeURIComponent(orgId)}/families`,
      status === 'archived' ? { status } : {},
      { cache: 'no-store' },
    )) ?? []
  );
}
