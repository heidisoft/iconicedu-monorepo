import { createHash, randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  PROFILE_THEME_KEYS,
  type AccountRow,
  type FamilyLinkInviteRow,
  type FamilyLinkInviteVM,
  type FamilyRelation,
  type SendFamilyInviteInput,
} from '@iconicedu/shared-types';
import {
  createSupabaseServiceClient,
  type SupabaseServiceClient,
} from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';
import { NotificationPreferencesService } from '@iconicedu/api/modules/notification-preferences/notification-preferences.service';
import { FamilyChildInvitesService } from './family-child-invites.service';

export const FAMILY_INVITE_EXPIRATION_DAYS = 7;

type SessionClient = ReturnType<typeof createSupabaseSessionClient>;
type InvitedKind = 'child' | 'guardian';

const normalizeEmail = (value?: string | null) => value?.trim().toLowerCase() ?? '';
const pickThemeKey = (kind: InvitedKind) =>
  kind === 'guardian'
    ? (PROFILE_THEME_KEYS[Math.floor(Math.random() * PROFILE_THEME_KEYS.length)] ??
      'teal')
    : 'teal';

function fail(error: { message?: string } | null | undefined, fallback: string): never {
  throw new InternalServerErrorException(error?.message ?? fallback);
}

export function toFamilyLinkInviteVM(row: FamilyLinkInviteRow): FamilyLinkInviteVM {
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

/**
 * Accepts a pending invite for the account it was sent to, matched by email or
 * phone. A child invite links the child to the guardian who sent it. The
 * status update only takes a still-pending invite, so a revoked or already
 * used invite cannot be accepted twice.
 */
export async function acceptFamilyInvite(
  supabase: SupabaseServiceClient,
  options: {
    inviteId: string;
    account: AccountRow;
    relation?: FamilyRelation;
    permissionsScope?: string[] | null;
  },
): Promise<FamilyLinkInviteVM> {
  const { data: inviteRow, error: inviteError } = await supabase
    .from('family_link_invites')
    .select('*')
    .eq('id', options.inviteId)
    .eq('org_id', options.account.org_id)
    .eq('status', 'pending')
    .limit(1)
    .maybeSingle<FamilyLinkInviteRow>();
  if (inviteError) fail(inviteError, 'Unable to load invite.');
  if (!inviteRow) throw new NotFoundException('Invite not found.');

  const email = normalizeEmail(options.account.email);
  const phone = options.account.phone_e164?.trim();
  const inviteEmail = normalizeEmail(inviteRow.invited_email) || null;
  const invitePhone = inviteRow.invited_phone_e164?.trim() ?? null;
  const emailMatch = email && inviteEmail && email === inviteEmail;
  const phoneMatch = phone && invitePhone && phone === invitePhone;
  if (!emailMatch && !phoneMatch) {
    throw new ForbiddenException('This invite is not associated with your account.');
  }

  const now = new Date().toISOString();
  const { data: acceptedRow, error: updateError } = await supabase
    .from('family_link_invites')
    .update({
      status: 'accepted',
      accepted_by_account_id: options.account.id,
      accepted_at: now,
      updated_at: now,
      updated_by: options.account.id,
    })
    .eq('id', inviteRow.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (updateError) fail(updateError, 'Unable to accept invite.');
  if (!acceptedRow) throw new NotFoundException('Invitation is no longer available.');

  if (inviteRow.invited_role === 'child') {
    const { error: linkError } = await supabase.from('family_links').upsert(
      {
        org_id: inviteRow.org_id,
        family_id: inviteRow.family_id,
        guardian_account_id: inviteRow.created_by_account_id,
        child_account_id: options.account.id,
        relation: options.relation ?? 'guardian',
        permissions_scope: options.permissionsScope ?? null,
        created_by: options.account.id,
        updated_by: options.account.id,
      },
      { onConflict: 'org_id,family_id,guardian_account_id,child_account_id' },
    );
    if (linkError) fail(linkError, 'Unable to link family.');
  }

  const { data: refreshed, error: refreshedError } = await supabase
    .from('family_link_invites')
    .select('*')
    .eq('id', inviteRow.id)
    .maybeSingle<FamilyLinkInviteRow>();
  if (refreshedError || !refreshed) {
    fail(refreshedError, 'Unable to load invite after acceptance.');
  }
  return toFamilyLinkInviteVM(refreshed);
}

/**
 * The family invites the web family settings send. Child invites go through
 * the hardened child-invite flow. Guardian invites keep the web's earlier
 * behaviour (ADR-038 phase 2): the invited account and its sign-in email use
 * the service role; the family and the invite are written with the caller's
 * own session, so row-level security still decides whether they may.
 */
@Injectable()
export class FamilyInvitesService {
  private readonly logger = new Logger(FamilyInvitesService.name);

  constructor(
    private readonly childInvites: FamilyChildInvitesService,
    private readonly notifications: NotificationPreferencesService,
  ) {}

  async send(
    authUserId: string,
    accessToken: string,
    input: SendFamilyInviteInput,
  ): Promise<FamilyLinkInviteVM> {
    if (!input?.orgId) throw new BadRequestException('orgId is required');
    if (input.invitedRole !== 'child' && input.invitedRole !== 'guardian') {
      throw new BadRequestException('invitedRole must be child or guardian');
    }
    const session = createSupabaseSessionClient(accessToken);
    const caller = await this.callerAccount(session, authUserId, input.orgId);

    if (input.invitedRole === 'child') {
      return this.childInvites.send(accessToken, {
        invitedEmail: input.invitedEmail,
        ...(input.targetAccountId
          ? { targetProfileId: await this.childProfileId(input) }
          : {}),
      });
    }
    return this.sendGuardianInvite(session, accessToken, caller, input);
  }

  async revoke(
    authUserId: string,
    accessToken: string,
    input: { orgId: string; inviteId: string },
  ) {
    if (!input?.orgId || !input.inviteId) {
      throw new BadRequestException('orgId and inviteId are required');
    }
    const session = createSupabaseSessionClient(accessToken);
    const caller = await this.callerAccount(session, authUserId, input.orgId);
    const { data: inviteRow, error } = await session
      .from('family_link_invites')
      .select('invited_email, status')
      .eq('id', input.inviteId)
      .eq('created_by_account_id', caller.id)
      .eq('org_id', input.orgId)
      .limit(1)
      .maybeSingle();
    if (error) fail(error, 'Unable to load invite.');
    if (!inviteRow) throw new NotFoundException('Invite not found.');

    // Cancelling an invitation never deletes the invited sign-in identity.
    const { error: deleteError } = await session
      .from('family_link_invites')
      .delete()
      .eq('id', input.inviteId)
      .eq('org_id', input.orgId)
      .eq('created_by_account_id', caller.id);
    if (deleteError) fail(deleteError, 'Unable to remove invite.');
    return { success: true };
  }

  /**
   * Accepts the pending invites the caller can see that were sent to their
   * email or phone. One that fails is logged and skipped, so loading the
   * sidebar never breaks on it.
   */
  async autoAccept(
    authUserId: string,
    accessToken: string,
    orgId: string,
  ): Promise<FamilyLinkInviteVM[]> {
    if (!orgId) throw new BadRequestException('orgId is required');
    const session = createSupabaseSessionClient(accessToken);
    const account = await this.callerAccount(session, authUserId, orgId);
    const { data: pending, error } = await session
      .from('family_link_invites')
      .select('id, invited_email, invited_phone_e164')
      .eq('org_id', orgId)
      .eq('status', 'pending')
      .is('deleted_at', null)
      .returns<
        Array<{
          id: string;
          invited_email: string | null;
          invited_phone_e164: string | null;
        }>
      >();
    if (error || !pending) return [];

    const email = normalizeEmail(account.email);
    const phone = account.phone_e164?.trim();
    const matches = pending.filter((invite) => {
      const inviteEmail = normalizeEmail(invite.invited_email);
      const invitePhone = invite.invited_phone_e164?.trim();
      return (
        (email && inviteEmail && inviteEmail === email) ||
        (phone && invitePhone && invitePhone === phone)
      );
    });

    const service = createSupabaseServiceClient();
    const accepted: FamilyLinkInviteVM[] = [];
    for (const invite of matches) {
      try {
        accepted.push(
          await acceptFamilyInvite(service, {
            inviteId: invite.id,
            account,
            relation: 'guardian',
          }),
        );
      } catch (acceptError) {
        this.logger.warn(
          `Could not auto-accept family invite ${invite.id} for account ${account.id}: ${
            acceptError instanceof Error ? acceptError.message : String(acceptError)
          }`,
        );
      }
    }
    return accepted;
  }

  /** The caller's own account in the organization, read with their session. */
  private async callerAccount(
    session: SessionClient,
    authUserId: string,
    orgId: string,
  ): Promise<AccountRow> {
    const { data, error } = await session
      .from('accounts')
      .select('*')
      .eq('auth_user_id', authUserId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .maybeSingle<AccountRow>();
    if (error) fail(error, 'Unable to load account.');
    if (!data) throw new ForbiddenException('Account not found');
    return data;
  }

  private async childProfileId(input: SendFamilyInviteInput) {
    const { data, error } = await createSupabaseServiceClient()
      .from('profiles')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('account_id', input.targetAccountId!)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (error) fail(error, 'Unable to load child profile.');
    if (!data) throw new BadRequestException('Invalid child profile.');
    return data.id;
  }

  private async sendGuardianInvite(
    session: SessionClient,
    accessToken: string,
    caller: AccountRow,
    input: SendFamilyInviteInput,
  ): Promise<FamilyLinkInviteVM> {
    const email = normalizeEmail(input.invitedEmail);
    if (!email) throw new BadRequestException('Invited email is required.');
    const service = createSupabaseServiceClient();

    const invited = await this.ensureInvitedAccount(service, accessToken, {
      orgId: input.orgId,
      email,
      createdBy: caller.id,
      kind: 'guardian',
    });
    const familyId = await this.ensureFamilyForGuardian(session, caller.id, input.orgId);

    if (!invited.auth_user_id) {
      const { data: org, error: orgError } = await service
        .from('orgs')
        .select('id, slug')
        .eq('id', input.orgId)
        .is('deleted_at', null)
        .maybeSingle<{ id: string; slug: string | null }>();
      if (orgError) fail(orgError, 'Unable to load organization.');
      if (!org?.slug) {
        fail(null, 'Unable to resolve organization slug for family invite redirect.');
      }
      const redirect = new URL(
        '/auth/callback',
        process.env.WEB_URL?.trim() || 'http://localhost:3000',
      );
      redirect.searchParams.set('org', org.slug);
      redirect.searchParams.set('intent', 'get-started');
      const { error: inviteError } = await service.auth.admin.inviteUserByEmail(email, {
        redirectTo: redirect.toString(),
      });
      if (inviteError) fail(inviteError, 'Unable to send the invitation email.');
    }

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + FAMILY_INVITE_EXPIRATION_DAYS);
    const { data, error } = await session
      .from('family_link_invites')
      .insert({
        org_id: input.orgId,
        family_id: familyId,
        invited_role: 'guardian',
        invited_email: email,
        invited_phone_e164: input.invitedPhoneE164 ?? null,
        invite_code_hash: createHash('sha256').update(randomUUID()).digest('hex'),
        created_by_account_id: caller.id,
        status: 'pending',
        expires_at: expiresAt.toISOString(),
        max_uses: 1,
        uses: 0,
        created_by: caller.id,
        updated_by: caller.id,
      })
      .select('*')
      .single<FamilyLinkInviteRow>();
    if (error || !data) fail(error, 'Unable to record invite.');
    return toFamilyLinkInviteVM(data);
  }

  /** The invited person's account and invited profile, created when missing. */
  private async ensureInvitedAccount(
    service: SupabaseServiceClient,
    accessToken: string,
    options: { orgId: string; email: string; createdBy: string; kind: InvitedKind },
  ): Promise<AccountRow> {
    const { data: existing, error: existingError } = await service
      .from('accounts')
      .select('*')
      .eq('org_id', options.orgId)
      .ilike('email', options.email)
      .is('deleted_at', null)
      .maybeSingle<AccountRow>();
    if (existingError) fail(existingError, 'Unable to look up the invited account.');

    const profileFor = (accountId: string) => ({
      org_id: options.orgId,
      account_id: accountId,
      kind: options.kind,
      display_name: options.kind === 'child' ? 'Invited child' : 'Invited guardian',
      first_name: null,
      last_name: null,
      avatar_source: 'seed',
      avatar_url: null,
      avatar_seed: accountId,
      timezone: 'UTC',
      locale: 'en-US',
      status: 'invited',
      ui_theme_key: pickThemeKey(options.kind),
    });

    if (existing) {
      await service
        .from('profiles')
        .upsert(profileFor(existing.id), { onConflict: 'org_id,account_id,kind' });
      return existing;
    }

    const { data: inserted, error: insertError } = await service
      .from('accounts')
      .insert({
        org_id: options.orgId,
        email: options.email,
        preferred_contact_channels: ['email'],
        status: 'invited',
        created_by: options.createdBy,
        updated_by: options.createdBy,
      })
      .select('*')
      .single<AccountRow>();
    if (insertError || !inserted) fail(insertError, 'Unable to create invited account.');

    const { data: profile, error: profileError } = await service
      .from('profiles')
      .upsert(profileFor(inserted.id), { onConflict: 'org_id,account_id,kind' })
      .select('id')
      .single<{ id: string }>();
    if (profileError || !profile) {
      fail(profileError, 'Unable to create invited profile.');
    }
    await this.notifications.seedDefaults(accessToken, {
      orgId: options.orgId,
      profileId: profile.id,
    });
    return inserted;
  }

  /** The family the guardian already belongs to or made, else a new one. */
  private async ensureFamilyForGuardian(
    session: SessionClient,
    guardianAccountId: string,
    orgId: string,
  ) {
    const { data: link } = await session
      .from('family_links')
      .select('family_id')
      .eq('guardian_account_id', guardianAccountId)
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ family_id: string }>();
    if (link?.family_id) return link.family_id;

    const { data: family } = await session
      .from('families')
      .select('id')
      .eq('org_id', orgId)
      .eq('created_by', guardianAccountId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (family?.id) return family.id;

    const { data: profile } = await session
      .from('profiles')
      .select('last_name')
      .eq('account_id', guardianAccountId)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle<{ last_name: string | null }>();
    const lastName = profile?.last_name?.trim();
    const { data: created, error } = await session
      .from('families')
      .insert({
        org_id: orgId,
        display_name: lastName ? `${lastName}'s Family` : 'Family',
        created_by: guardianAccountId,
      })
      .select('id')
      .single<{ id: string }>();
    if (error || !created) fail(error, 'Unable to create family record.');
    return created.id;
  }
}
