import type { SupabaseClient } from '@supabase/supabase-js';

import type { FamilyLinkInviteRow, FamilyLinkInviteVM } from '@iconicedu/shared-types';

// Sending, cancelling and accepting family invites belong to apps/api
// (`/family-invites`, ADR-038 phase 2). These session reads move with the
// signed-in user endpoint in phase 4.

export function mapFamilyLinkInviteRowToVM(row: FamilyLinkInviteRow): FamilyLinkInviteVM {
  return {
    id: row.id,
    orgId: row.org_id,
    familyId: row.family_id,
    invitedRole: row.invited_role,
    invitedEmail: row.invited_email ?? null,
    invitedPhoneE164: row.invited_phone_e164 ?? null,
    status: row.status,
    expiresAt: row.expires_at ?? null,
    acceptedByAccountId: row.accepted_by_account_id ?? null,
    acceptedAt: row.accepted_at ?? null,
    maxUses: row.max_uses,
    uses: row.uses,
    createdByAccountId: row.created_by_account_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function findFamilyInviteForAccount(options: {
  supabase: SupabaseClient;
  orgId: string;
  accountId: string;
  email?: string | null;
}) {
  const normalizedEmail = options.email?.trim().toLowerCase();
  let query = options.supabase
    .from('family_link_invites')
    .select('*')
    .eq('org_id', options.orgId)
    .is('deleted_at', null)
    .in('status', ['pending', 'accepted'])
    .limit(1);

  if (normalizedEmail) {
    query = query.or(
      `accepted_by_account_id.eq.${options.accountId},invited_email.eq.${normalizedEmail}`,
    );
  } else {
    query = query.eq('accepted_by_account_id', options.accountId);
  }

  const { data } = await query.maybeSingle<FamilyLinkInviteRow>();
  return data ?? null;
}
