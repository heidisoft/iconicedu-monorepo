// Sending, cancelling and accepting family invites belong to apps/api
// (`/family-invites`, ADR-038 phase 2); the signed-in person's invites come with
// their sidebar view (phase 4b). The mapper is shared with apps/api.
export { mapFamilyLinkInviteRowToVM } from '@iconicedu/utils';
