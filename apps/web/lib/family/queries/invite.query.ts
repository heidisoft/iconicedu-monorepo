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
