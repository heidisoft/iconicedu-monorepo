import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { createSupabaseServiceClient } from '@iconicedu/api/lib/supabase/service';
import { createSupabaseSessionClient } from '@iconicedu/api/lib/supabase/session';

const PRESENCE_DISPLAY_STATUSES = new Set(['online', 'away', 'busy', 'idle', 'offline']);

export type PresenceUpdateInput = {
  orgId: string;
  profileId: string;
  status: string;
  /** A custom status the person sets. Absent keys leave the saved value alone. */
  stateText?: string | null;
  stateEmoji?: string | null;
  stateExpiresAt?: string | null;
  /** Clears the custom status, whatever the keys above say. */
  clearState?: boolean;
};

const STATE_TEXT_MAX = 100;
const STATE_EMOJI_MAX = 16;

/** The custom-status columns to write: only those the body names. */
export function customStateColumns(body: PresenceUpdateInput): Record<string, unknown> {
  if (body.clearState === true) {
    return { state_text: null, state_emoji: null, state_expires_at: null };
  }
  const columns: Record<string, unknown> = {};
  const text = (value: unknown, max: number) => {
    if (value != null && typeof value !== 'string') {
      throw new BadRequestException('Invalid presence update.');
    }
    const trimmed = value?.trim() ?? '';
    if (trimmed.length > max) throw new BadRequestException('Status text is too long.');
    return trimmed || null;
  };
  if (Object.prototype.hasOwnProperty.call(body, 'stateText')) {
    columns.state_text = text(body.stateText, STATE_TEXT_MAX);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'stateEmoji')) {
    columns.state_emoji = text(body.stateEmoji, STATE_EMOJI_MAX);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'stateExpiresAt')) {
    const raw = typeof body.stateExpiresAt === 'string' ? body.stateExpiresAt.trim() : '';
    const parsed = raw ? new Date(raw) : null;
    columns.state_expires_at =
      parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
  }
  return columns;
}

@Injectable()
export class PresenceService {
  async list(accessToken: string, input: { orgId: string; profileIds: string[] }) {
    const supabase = createSupabaseSessionClient(accessToken);
    const { data, error } = await supabase
      .from('profile_presence')
      .select('profile_id, live_status, display_status, last_seen_at, deleted_at')
      .eq('org_id', input.orgId)
      .in('profile_id', input.profileIds)
      .is('deleted_at', null);
    if (error) throw new InternalServerErrorException(error.message);
    return data ?? [];
  }

  /**
   * Records presence for a profile the signed-in user may act as: their own, or a
   * child linked to their account (mobile family view reports the active
   * profile). The write uses the service role, so this check is what stops one
   * user from setting another user's status. The user is taken from Supabase's
   * verification of the token, not from the (unverified) decoded JWT.
   */
  async update(accessToken: string, body: PresenceUpdateInput) {
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const profileId = typeof body?.profileId === 'string' ? body.profileId.trim() : '';
    const status = typeof body?.status === 'string' ? body.status.trim() : '';
    if (!orgId || !profileId || !PRESENCE_DISPLAY_STATUSES.has(status)) {
      throw new BadRequestException('Invalid presence update.');
    }
    const customState = customStateColumns(body);

    const {
      data: { user },
      error: authError,
    } = await createSupabaseSessionClient(accessToken).auth.getUser();
    if (authError || !user) throw new ForbiddenException();

    const supabase = createSupabaseServiceClient();
    await this.assertCanActAsProfile(supabase, {
      authUserId: user.id,
      orgId,
      profileId,
    });

    const now = new Date().toISOString();
    const liveStatus =
      status === 'online' ? 'in_class' : status === 'away' ? 'away' : status;
    const { error } = await supabase.from('profile_presence').upsert(
      {
        org_id: orgId,
        profile_id: profileId,
        live_status: liveStatus,
        display_status: status,
        last_seen_at: now,
        presence_loaded: true,
        deleted_at: null,
        ...customState,
      },
      { onConflict: 'org_id,profile_id' },
    );
    if (error) throw new InternalServerErrorException(error.message);
    return { success: true };
  }

  private async assertCanActAsProfile(
    supabase: ReturnType<typeof createSupabaseServiceClient>,
    input: { authUserId: string; orgId: string; profileId: string },
  ) {
    const { data: account, error: accountError } = await supabase
      .from('accounts')
      .select('id')
      .eq('auth_user_id', input.authUserId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (accountError) throw new InternalServerErrorException(accountError.message);
    if (!account) throw new ForbiddenException();

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('id', input.profileId)
      .eq('org_id', input.orgId)
      .is('deleted_at', null)
      .maybeSingle<{ account_id: string | null }>();
    if (profileError) throw new InternalServerErrorException(profileError.message);
    if (!profile?.account_id) throw new ForbiddenException();
    if (profile.account_id === account.id) return;

    const { data: familyLink, error: familyLinkError } = await supabase
      .from('family_links')
      .select('id')
      .eq('org_id', input.orgId)
      .eq('guardian_account_id', account.id)
      .eq('child_account_id', profile.account_id)
      .is('deleted_at', null)
      .maybeSingle<{ id: string }>();
    if (familyLinkError) throw new InternalServerErrorException(familyLinkError.message);
    if (!familyLink) throw new ForbiddenException();
  }
}
